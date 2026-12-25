import { useEffect, useState } from 'react';
import {
  listedContracts,
  ROLL_SERIES,
  today,
  type ContractBook,
  type QuoteResult,
} from '@core/index';
import { getSession } from './backend';
import { IS_PUBLIC, MEMBERS_ENABLED } from './edition';
import { getBackend } from './store';

// Bid and ask of every listed contract month, for the near/far spreads.
// Always asks for the same full list, so the request says nothing about what
// is held. Kept in memory only: these are public prices, not the user's data.
//
// The public edition shows the snapshot first, which is hours old, and then
// asks the members' backend for TAIFEX prices of this minute when signed in.

const REFRESH_MS = 60_000;

export interface ContractQuotes {
  books: ReadonlyMap<string, ContractBook>;
  loading: boolean;
  /**
   * Where TAIFEX prices come from: a backend asked just now, or the published
   * snapshot, either because there is no backend or because it `failed`.
   */
  taifex: 'live' | 'snapshot' | 'failed';
}

/** `books` with the newer book of each contract: a snapshot never replaces a live price. */
export function newerBooks(
  books: ReadonlyMap<string, ContractBook>,
  quotes: QuoteResult[],
): Map<string, ContractBook> {
  const merged = new Map(books);
  for (const { symbol, book } of quotes) {
    if (book && !(book.at < (merged.get(symbol)?.at ?? ''))) merged.set(symbol, book);
  }
  return merged;
}

let state: ContractQuotes = { books: new Map(), loading: false, taifex: 'snapshot' };
const listeners = new Set<() => void>();
let lastLoad = 0;

function set(next: ContractQuotes) {
  state = next;
  listeners.forEach((l) => l());
}

async function load() {
  const backend = getBackend();
  if (!backend || state.loading || Date.now() - lastLoad < REFRESH_MS / 2) return;
  lastLoad = Date.now();
  set({ ...state, loading: true });
  const items = ROLL_SERIES.flatMap((series) => listedContracts(series, today())).map((c) => ({
    source: c.source,
    symbol: c.quoteSymbol,
  }));
  // A month that failed keeps its last book, whose own time shows its age.
  const ask = async (live: boolean, wanted: typeof items) => {
    try {
      const res = await backend.call({ action: 'quotes', items: wanted, live });
      const quotes = (res.ok && res.quotes) || [];
      set({ ...state, books: newerBooks(state.books, quotes) });
      return quotes.some((q) => q.source === 'taifex' && q.book);
    } catch {
      return false;
    }
  };
  const answered = await ask(false, items);
  let taifex: ContractQuotes['taifex'] = 'snapshot';
  if (!IS_PUBLIC) {
    if (backend.remote) taifex = answered ? 'live' : 'failed';
  } else if (MEMBERS_ENABLED && getSession()) {
    const exchange = items.filter((i) => i.source === 'taifex');
    taifex = (await ask(true, exchange)) ? 'live' : 'failed';
  }
  set({ ...state, loading: false, taifex });
}

/** Contract prices, refreshed every minute while the tab is visible and `active`. */
export function useContractQuotes(active = true): ContractQuotes {
  const [, tick] = useState(0);
  useEffect(() => {
    const listener = () => tick((n) => n + 1);
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }, []);
  useEffect(() => {
    if (!active) return;
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [active]);
  return state;
}
