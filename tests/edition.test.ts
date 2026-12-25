import { afterEach, describe, expect, it, vi } from 'vitest';

// The public edition takes its members' backend from a build variable and
// accepts nothing but an Apps Script web app address.

async function edition(env: Record<string, string>) {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  return import('../src/web/edition');
}

afterEach(() => vi.unstubAllEnvs());

// Assembled at run time so the privacy check, which refuses real deployment
// addresses in the repository, does not flag these fictional ones.
const PREFIX = ['https://script.google.com', 'macros', 's'].join('/');
const ID = 'AKfycbx_fictional-deployment-id_0123456789';
const GOOD = `${PREFIX}/${ID}/exec`;

describe('edition', () => {
  it('offers members in the public edition only with a GAS address', async () => {
    const e = await edition({ VITE_EXFOLIO_EDITION: 'public', VITE_EXFOLIO_GAS_URL: GOOD });
    expect(e.PUBLIC_GAS_URL).toBe(GOOD);
    expect(e.MEMBERS_ENABLED).toBe(true);
    const none = await edition({ VITE_EXFOLIO_EDITION: 'public', VITE_EXFOLIO_GAS_URL: '' });
    expect(none.MEMBERS_ENABLED).toBe(false);
  });

  it.each([
    GOOD.replace('https:', 'http:'),
    GOOD.replace('script.google.com', 'script.google.com.evil.example'),
    `https://evil.example/?${GOOD}`,
    GOOD.replace('/exec', '/dev'),
    `${GOOD}?next=https://evil.example`,
  ])('ignores %s', async (url) => {
    const e = await edition({ VITE_EXFOLIO_EDITION: 'public', VITE_EXFOLIO_GAS_URL: url });
    expect(e.PUBLIC_GAS_URL).toBe('');
    expect(e.MEMBERS_ENABLED).toBe(false);
  });

  it('tells Google which site is asking, but only when members can sign in', async () => {
    type Tag = { attrs: Record<string, string> };
    type Named = { name?: string; transformIndexHtml?: () => Tag[] };
    const referrer = async (gasUrl: string) => {
      vi.resetModules();
      vi.stubEnv('VITE_EXFOLIO_EDITION', 'public');
      vi.stubEnv('VITE_EXFOLIO_GAS_URL', gasUrl);
      const { default: config } = await import('../vite.config');
      const plugins = (config.plugins as Named[]).flat();
      const tags = plugins.find((p) => p.name === 'exfolio-csp')!.transformIndexHtml!();
      return tags.find((t) => t.attrs.name === 'referrer')!.attrs.content;
    };
    expect(await referrer(GOOD)).toBe('strict-origin');
    expect(await referrer('')).toBe('no-referrer');
  });

  it('asks Apps Script only for prices wanted live', async () => {
    await edition({ VITE_EXFOLIO_EDITION: 'public', VITE_EXFOLIO_GAS_URL: GOOD });
    const { connectBackend, setSession } = await import('../src/web/backend');
    const calls: Array<{ url: string; body?: string }> = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push({ url: url.split('?')[0], body: init?.body as string });
      return { ok: true, json: async () => ({ ok: true, generatedAt: '', quotes: [] }) };
    });
    setSession('fictional-session');
    const backend = await connectBackend();
    const items = [{ source: 'taifex' as const, symbol: 'TMFB7-F' }];
    await backend.call({ action: 'quotes', items });
    await backend.call({ action: 'quotes', items, live: true });
    expect(calls.map((c) => c.url)).toEqual(['./quotes.json', GOOD]);
    expect(JSON.parse(calls[1].body!)).toMatchObject({ session: 'fictional-session', items });
    vi.unstubAllGlobals();
  });

  it('keeps a live contract price when an older snapshot arrives', async () => {
    const { newerBooks } = await import('../src/web/contractQuotes');
    const quote = (at: string, bid: number) => ({
      source: 'taifex' as const,
      symbol: 'TMFB7-F',
      book: { bid, session: 'day' as const, at },
    });
    const live = newerBooks(new Map(), [quote('2027-01-14T02:00:00.000Z', 39_081)]);
    const after = newerBooks(live, [quote('2027-01-13T20:00:00.000Z', 38_000)]);
    expect(after.get('TMFB7-F')!.bid).toBe(39_081);
    const next = newerBooks(live, [quote('2027-01-14T02:01:00.000Z', 39_090)]);
    expect(next.get('TMFB7-F')!.bid).toBe(39_090);
  });

  it('never uses the address in the full edition', async () => {
    const e = await edition({ VITE_EXFOLIO_EDITION: 'full', VITE_EXFOLIO_GAS_URL: GOOD });
    expect(e.PUBLIC_GAS_URL).toBe('');
    expect(e.MEMBERS_ENABLED).toBe(true);
  });
});
