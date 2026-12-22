import { useEffect, useState } from 'react';
import { listedContracts, ROLL_SERIES, today, type ContractBook } from '@core/index';
import { getBackend } from './store';

// Bid and ask of every listed contract month, for the near/far spreads.
// Always asks for the same full list, so the request says nothing about what
// is held. Kept in memory only: these are public prices, not the user's data.

const REFRESH_MS = 60_000;

export interface ContractQuotes {
  books: ReadonlyMap<string, ContractBook>;
  loading: boolean;
}

let state: ContractQuotes = { books: new Map(), loading: false };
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
  const books = new Map(state.books);
  try {
    const res = await backend.call({ action: 'quotes', items });
    // A month that failed keeps its last book, whose own time shows its age.
    for (const q of (res.ok && res.quotes) || []) if (q.book) books.set(q.symbol, q.book);
  } catch {
    // The page shows the prices it has, or that there are none.
  }
  set({ books, loading: false });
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
