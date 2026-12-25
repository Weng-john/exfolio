import {
  isDeliverySymbol,
  parseBookTicker,
  type HistoryPointResult,
  type HistoryResult,
  type QuoteRequestItem,
  type QuoteResult,
} from '../src/core/api';
import { listedContracts, ROLL_SERIES } from '../src/core/rollSeries';

// Free public sources, fetched server-side because none of them allows
// cross-origin browser calls reliably. Both are unofficial for this use:
// prices may be delayed and the endpoints may change or rate-limit.

const TTL_MS = 20_000;
const cache = new Map<string, { at: number; result: QuoteResult }>();

async function getJson(url: string): Promise<any> {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (exfolio local quote proxy)',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function yahoo(symbol: string): Promise<Partial<QuoteResult>> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=1d`;
  const meta = (await getJson(url))?.chart?.result?.[0]?.meta;
  if (!meta || !Number.isFinite(meta.regularMarketPrice) || !(meta.regularMarketPrice > 0)) {
    throw new Error('No price in response');
  }
  return {
    price: meta.regularMarketPrice,
    currency: meta.currency,
    asOf: new Date((meta.regularMarketTime ?? Date.now() / 1000) * 1000).toISOString(),
    status: 'delayed',
  };
}

async function binance(symbol: string): Promise<Partial<QuoteResult>> {
  const url = `https://api.binance.com/api/v3/ticker/price?symbol=${encodeURIComponent(symbol)}`;
  const body = await getJson(url);
  const price = Number(body?.price);
  if (!Number.isFinite(price) || !(price > 0)) throw new Error('No price in response');
  return { price, asOf: new Date().toISOString(), status: 'realtime' };
}

/** Binance USDⓈ-M perpetuals, including TradFi contracts such as SPYUSDT. */
async function binanceFutures(symbol: string): Promise<Partial<QuoteResult>> {
  const book = isDeliverySymbol(symbol)
    ? parseBookTicker(
        await getJson(
          `https://fapi.binance.com/fapi/v1/ticker/bookTicker?symbol=${encodeURIComponent(symbol)}`,
        ),
      )
    : undefined;
  const url = `https://fapi.binance.com/fapi/v1/ticker/price?symbol=${encodeURIComponent(symbol)}`;
  const body = await getJson(url);
  const price = Number(body?.price);
  if (!Number.isFinite(price) || !(price > 0)) throw new Error('No price in response');
  return {
    price,
    asOf: new Date(Number(body?.time) || Date.now()).toISOString(),
    status: 'realtime',
    ...(book && { book: { ...book, last: price } }),
  };
}

// One call returns every contract month of a product, so the list is cached
// per product and session, and calls are made one at a time: the site
// answers bursts with errors.
const TAIFEX_TTL_MS = 90_000;
const taipeiDay = (at: Date) => new Date(at.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
const TAIFEX_REFUSED_MS = 10 * 60_000;
let taifexRefusedAt = -Infinity;

/**
 * POST to the exchange's quote site. Since 2026-12-25 it may answer 403 with a
 * check for humans. That is taken as a no: nothing more is asked for a while,
 * and the caller falls back to the exchange's open data.
 */
async function taifexPost(path: string, body: unknown): Promise<TaifexRow[]> {
  if (Date.now() - taifexRefusedAt < TAIFEX_REFUSED_MS) throw new Error('HTTP 403');
  const res = await fetch(`https://mis.taifex.com.tw/futures/api/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'Mozilla/5.0 (exfolio local quote proxy)',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (res.status === 403) taifexRefusedAt = Date.now();
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json())?.RtData?.QuoteList ?? [];
}

const taifexLists = new Map<string, { at: number; list: TaifexRow[] }>();
let taifexQueue: Promise<unknown> = Promise.resolve();

function taifexList(cid: string, marketType: string): Promise<TaifexRow[]> {
  const run = async () => {
    const key = `${cid}:${marketType}`;
    const hit = taifexLists.get(key);
    if (hit && Date.now() - hit.at < TAIFEX_TTL_MS) return hit.list;
    try {
      const list = await taifexPost('getQuoteList', {
        MarketType: marketType,
        SymbolType: 'F',
        KindID: '1',
        CID: cid,
        ExpireMonth: '',
        RowSize: '全部',
        PageNo: '',
        SortColumn: '',
        AscDesc: 'A',
      });
      taifexLists.set(key, { at: Date.now(), list });
      return list;
    } catch (err) {
      // Keep serving the last good list: its own timestamp shows how old it is.
      if (hit) return hit.list;
      throw err;
    }
  };
  const next = taifexQueue.then(run, run);
  taifexQueue = next.catch(() => undefined);
  return next;
}

export interface TaifexRow {
  CBestBidPrice?: string;
  CBestAskPrice?: string;
  SymbolID?: string;
  CLastPrice?: string;
  CDate?: string;
  CTime?: string;
}

/**
 * Pick the latest trade for a TAIFEX symbol from the regular ('0') and
 * after-hours ('1') quote lists. `symbol` is a product code such as TXF
 * (the nearest monthly contract is used) or a contract id such as TXFK6-F.
 */
export function pickTaifexQuote(
  symbol: string,
  lists: Record<'0' | '1', TaifexRow[]>,
): { price: number; at: number } | undefined {
  const exact = symbol.includes('-');
  const cid = exact ? symbol.slice(0, 3) : symbol;
  // Contract ids end in -F in the regular session and -M after hours.
  const monthly = new RegExp(`^${cid}[A-L]\\d-[FM]$`);
  const contract = exact ? symbol.replace(/-[FM]$/, '') : '';
  let best: { price: number; at: number } | undefined;
  for (const session of ['0', '1'] as const) {
    const row = lists[session].find((q) =>
      exact
        ? String(q.SymbolID).replace(/-[FM]$/, '') === contract
        : monthly.test(q.SymbolID ?? ''),
    );
    const trade = row && lastTrade(row, session === '1');
    if (trade && (!best || trade.at > best.at)) best = trade;
  }
  return best;
}

/** A row's last trade, if it has one. */
function lastTrade(row: TaifexRow, night: boolean): { price: number; at: number } | undefined {
  const price = Number(row.CLastPrice);
  const d = row.CDate ?? '';
  if (!Number.isFinite(price) || !(price > 0) || !/^\d{8}$/.test(d)) return undefined;
  const t = String(row.CTime ?? '').padStart(6, '0');
  let at = new Date(
    `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}T${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4, 6)}+08:00`,
  ).getTime();
  // After-hours trades past midnight still carry the previous calendar date.
  if (night && Number(t.slice(0, 2)) < 15) at += 86_400_000;
  return { price, at };
}

/**
 * Quotes for the dated contracts of one product, from rows of both sessions.
 * Bid, ask and `last` all come from one session, the same for every month:
 * the one the nearest contract traded in most recently. Prices of two
 * sessions side by side would look like a spread and not be one.
 */
export function pickContractBooks(
  symbols: string[],
  rows: TaifexRow[],
  now: Date,
): Map<string, Partial<QuoteResult>> {
  const byId = new Map(rows.filter((r) => r.SymbolID).map((r) => [r.SymbolID!, r]));
  const rowOf = (symbol: string, night: boolean) =>
    byId.get(symbol.replace(/-[FM]$/, night ? '-M' : '-F'));
  const tradeOf = (symbol: string, night: boolean) => {
    const row = rowOf(symbol, night);
    return row && lastTrade(row, night);
  };
  const near = symbols[0];
  const night = (tradeOf(near, true)?.at ?? 0) > (tradeOf(near, false)?.at ?? 0);
  const positive = (text?: string) => (Number(text) > 0 ? Number(text) : undefined);

  const out = new Map<string, Partial<QuoteResult>>();
  for (const symbol of symbols) {
    const row = rowOf(symbol, night);
    if (!row) continue;
    const trades = [tradeOf(symbol, false), tradeOf(symbol, true)].filter((t) => t !== undefined);
    const latest = trades.sort((a, b) => b.at - a.at)[0];
    out.set(symbol, {
      ...(latest && { price: latest.price, asOf: new Date(latest.at).toISOString() }),
      currency: 'TWD',
      status: 'delayed',
      book: {
        // The "best" fields include orders the exchange derives from its
        // spread book, which can be traded against like any other.
        bid: positive(row.CBestBidPrice),
        ask: positive(row.CBestAskPrice),
        last: tradeOf(symbol, night)?.price,
        session: night ? 'night' : 'day',
        at: now.toISOString(),
      },
    });
  }
  return out;
}

type ContractBooks = Map<string, Partial<QuoteResult>>;
const contractBooks = new Map<string, { at: number; books: Promise<ContractBooks> }>();

/** Every listed month of a product in one request, cached like the lists above. */
function taifexContracts(product: string): Promise<ContractBooks> {
  const hit = contractBooks.get(product);
  if (hit && Date.now() - hit.at < TAIFEX_TTL_MS) return hit.books;
  const load = async () => {
    const now = new Date();
    const series = ROLL_SERIES.find((s) => s.product === product && s.source === 'taifex');
    if (!series) throw new Error('Unknown futures product');
    const symbols = listedContracts(series, taipeiDay(now)).map((c) => c.quoteSymbol);
    const rows = await taifexPost('getQuoteDetail', {
      SymbolID: symbols.flatMap((s) => [s, s.replace(/-F$/, '-M')]),
    });
    return pickContractBooks(symbols, rows, now);
  };
  // Share the queue with the lists: the site answers bursts with errors.
  const books = taifexQueue.then(load, load);
  taifexQueue = books.catch(() => undefined);
  contractBooks.set(product, { at: Date.now(), books });
  books.catch(() => contractBooks.delete(product));
  return books;
}

/** One row of the exchange's open data: a contract in one session of a day. */
export interface TaifexDailyRow {
  Date: string;
  Contract: string;
  'ContractMonth(Week)': string;
  TradingSession: string;
  Last: string;
  BestBid: string;
  BestAsk: string;
}

/**
 * The regular session's closing quote from the daily report. `symbol` is a
 * product code (its nearest month) or a contract id. The after-hours rows of a
 * date are the night before that day's session, so they are always older.
 */
export function pickDailyQuote(
  symbol: string,
  rows: TaifexDailyRow[],
  today: string,
): Partial<QuoteResult> | undefined {
  const product = symbol.slice(0, 3);
  const series = ROLL_SERIES.find((s) => s.product === product && s.source === 'taifex');
  if (!series) return undefined;
  const listed = listedContracts(series, today);
  const contract = symbol.includes('-') ? listed.find((c) => c.quoteSymbol === symbol) : listed[0];
  const row = rows.find(
    (r) =>
      r.Contract === series.symbol &&
      r['ContractMonth(Week)'] === contract?.month.replace('-', '') &&
      r.TradingSession === '一般',
  );
  if (!row || !/^\d{8}$/.test(row.Date)) return undefined;
  // Empty fields are written as "-" or "NULL".
  const positive = (text: string) => (Number(text) > 0 ? Number(text) : undefined);
  const { Date: d } = row;
  const close = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}T13:45:00+08:00`;
  const at = new Date(close).toISOString();
  const last = positive(row.Last);
  const book = { bid: positive(row.BestBid), ask: positive(row.BestAsk), last };
  return {
    ...(last !== undefined && { price: last, asOf: at }),
    currency: 'TWD',
    status: 'delayed',
    book: { ...book, session: 'day', at },
  };
}

const DAILY_TTL_MS = 10 * 60_000;
let daily: { at: number; rows: Promise<TaifexDailyRow[]> } | undefined;

/** The daily report of every futures contract, which the exchange offers for reuse. */
function taifexDaily(): Promise<TaifexDailyRow[]> {
  if (daily && Date.now() - daily.at < DAILY_TTL_MS) return daily.rows;
  const load = async () => {
    const res = await fetch('https://openapi.taifex.com.tw/v1/DailyMarketReportFut', {
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as TaifexDailyRow[];
  };
  const rows = load();
  daily = { at: Date.now(), rows };
  rows.catch(() => (daily = undefined));
  return rows;
}

async function taifex(symbol: string): Promise<Partial<QuoteResult>> {
  try {
    return await taifexLive(symbol);
  } catch (err) {
    const rows = await taifexDaily().catch(() => []);
    const quote = pickDailyQuote(symbol, rows, taipeiDay(new Date()));
    if (!quote) throw err;
    return quote;
  }
}

async function taifexLive(symbol: string): Promise<Partial<QuoteResult>> {
  const cid = symbol.slice(0, 3);
  if (symbol.includes('-') && ROLL_SERIES.some((s) => s.product === cid)) {
    const quote = (await taifexContracts(cid)).get(symbol);
    if (quote) return quote;
    if (cid === 'SRF') throw new Error('No price in response');
  }
  const best = pickTaifexQuote(symbol, {
    '0': await taifexList(cid, '0'),
    '1': await taifexList(cid, '1'),
  });
  if (!best) throw new Error('No price in response');
  return {
    price: best.price,
    currency: 'TWD',
    asOf: new Date(best.at).toISOString(),
    status: 'delayed',
  };
}

async function fetchOne(item: QuoteRequestItem): Promise<QuoteResult> {
  const key = `${item.source}:${item.symbol}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.result;
  let result: QuoteResult;
  try {
    if (item.source === 'yahoo') result = { ...item, ...(await yahoo(item.symbol)) };
    else if (item.source === 'binance') result = { ...item, ...(await binance(item.symbol)) };
    else if (item.source === 'binance_futures') {
      result = { ...item, ...(await binanceFutures(item.symbol)) };
    } else if (item.source === 'taifex') result = { ...item, ...(await taifex(item.symbol)) };
    else result = { ...item, error: 'Manual source has no remote quote' };
  } catch (err) {
    result = { ...item, error: err instanceof Error ? err.message : String(err) };
  }
  if (!result.error) cache.set(key, { at: Date.now(), result });
  return result;
}

const MAX_PARALLEL = 6;

/**
 * Quotes for up to 300 items, a few requests at a time: firing a long
 * catalogue at a source all at once gets the whole batch rate-limited.
 */
export async function fetchQuotes(items: QuoteRequestItem[]): Promise<QuoteResult[]> {
  const list = (items ?? []).slice(0, 300);
  const results: QuoteResult[] = new Array(list.length);
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const i = next++;
      results[i] = await fetchOne(list[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL, list.length) }, worker));
  return results;
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

async function yahooHistory(symbol: string, from: string): Promise<HistoryPointResult[]> {
  const start = Math.floor(new Date(`${from}T00:00:00Z`).getTime() / 1000);
  const end = Math.floor(Date.now() / 1000);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&period1=${start}&period2=${end}`;
  const result = (await getJson(url))?.chart?.result?.[0];
  const stamps: number[] = result?.timestamp ?? [];
  const closes: Array<number | null> = result?.indicators?.quote?.[0]?.close ?? [];
  const adjusted: Array<number | null> = result?.indicators?.adjclose?.[0]?.adjclose ?? [];
  // Shift by the exchange offset so the date is the local trading day.
  const offset = (result?.meta?.gmtoffset ?? 0) * 1000;
  const points: HistoryPointResult[] = [];
  stamps.forEach((t, i) => {
    const close = closes[i];
    if (typeof close !== 'number') return;
    const adj = adjusted[i];
    points.push({
      date: day(t * 1000 + offset),
      close,
      ...(typeof adj === 'number' ? { adjClose: adj } : {}),
    });
  });
  return points;
}

async function binanceHistory(symbol: string, from: string): Promise<HistoryPointResult[]> {
  const points: HistoryPointResult[] = [];
  let start = new Date(`${from}T00:00:00Z`).getTime();
  // 1000 daily candles per call; a handful of calls covers many years.
  for (let page = 0; page < 10; page++) {
    const url = `https://api.binance.com/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=1d&startTime=${start}&limit=1000`;
    const rows: unknown[][] = await getJson(url);
    if (!Array.isArray(rows) || !rows.length) break;
    for (const row of rows) points.push({ date: day(Number(row[0])), close: Number(row[4]) });
    if (rows.length < 1000) break;
    start = Number(rows[rows.length - 1][0]) + 86_400_000;
  }
  return points;
}

async function historyOne(item: QuoteRequestItem, from: string): Promise<HistoryResult> {
  try {
    if (item.source === 'yahoo') return { ...item, points: await yahooHistory(item.symbol, from) };
    if (item.source === 'binance')
      return { ...item, points: await binanceHistory(item.symbol, from) };
    return { ...item, points: [], error: 'Manual source has no remote history' };
  } catch (err) {
    return { ...item, points: [], error: err instanceof Error ? err.message : String(err) };
  }
}

export function fetchHistory(items: QuoteRequestItem[], from: string): Promise<HistoryResult[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from ?? '')) throw new Error('`from` must be YYYY-MM-DD');
  return Promise.all((items ?? []).slice(0, 50).map((item) => historyOne(item, from)));
}
