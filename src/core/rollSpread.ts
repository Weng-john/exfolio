import { daysBetween } from './dates';
import type { ContractBook } from './api';
import { listedContracts, type ContractMonth, type RollSeries } from './rollSeries';
import type { ISODate } from './types';

// The price of moving a position from one contract month to a later one.

export type RollDirection = 'long' | 'short';

export interface RollSpread {
  /** Price the near month closes at and the far month opens at, if tradable now. */
  closePrice?: number;
  openPrice?: number;
  /**
   * Points paid per unit to roll at those prices; negative when rolling earns.
   * A long sells the near bid and buys the far ask; a short does the reverse.
   */
  cost?: number;
  /** `cost` as a yearly rate of the near price, over the time the roll buys. */
  annualCost?: number;
  /** Far last trade − near last trade, for comparison with quote screens. */
  lastSpread?: number;
  /** Days between the two expiries. */
  days: number;
  /** Why there is no cost, when there is none. */
  problem?: string;
}

export function rollSpread(
  direction: RollDirection,
  near: { expiry: ISODate; book?: ContractBook },
  far: { expiry: ISODate; book?: ContractBook },
): RollSpread {
  const days = daysBetween(near.expiry, far.expiry);
  if (!near.book || !far.book) return { days, problem: '沒有報價' };
  // A day-session price against a night-session one is not a spread.
  if (near.book.session !== far.book.session) return { days, problem: '兩個月份的盤別不同' };
  const lastSpread =
    near.book.last !== undefined && far.book.last !== undefined
      ? far.book.last - near.book.last
      : undefined;
  const long = direction === 'long';
  const closePrice = long ? near.book.bid : near.book.ask;
  const openPrice = long ? far.book.ask : far.book.bid;
  if (closePrice === undefined || openPrice === undefined) {
    const side = (closePrice === undefined) === long ? '買價' : '賣價';
    const month = closePrice === undefined ? '近月' : '遠月';
    return { lastSpread, days, problem: `${month}沒有${side}` };
  }
  const cost = long ? openPrice - closePrice : closePrice - openPrice;
  return {
    closePrice,
    openPrice,
    cost,
    annualCost: days > 0 ? (cost / closePrice) * (365 / days) : undefined,
    lastSpread,
    days,
  };
}

export interface SpreadRow {
  near: ContractMonth;
  far: ContractMonth;
  nearBook?: ContractBook;
  farBook?: ContractBook;
  spread: RollSpread;
}

/** The cost of rolling from one month (the front one by default) to each later month. */
export function spreadLadder(
  series: RollSeries,
  today: ISODate,
  books: ReadonlyMap<string, ContractBook>,
  options: { direction?: RollDirection; nearMonth?: string } = {},
): SpreadRow[] {
  const listed = listedContracts(series, today);
  const near = listed.find((c) => c.month === options.nearMonth) ?? listed[0];
  const nearBook = books.get(near.quoteSymbol);
  return listed
    .filter((far) => far.expiry > near.expiry)
    .map((far) => {
      const farBook = books.get(far.quoteSymbol);
      const spread = rollSpread(
        options.direction ?? 'long',
        { expiry: near.expiry, book: nearBook },
        { expiry: far.expiry, book: farBook },
      );
      return { near, far, nearBook, farBook, spread };
    });
}
