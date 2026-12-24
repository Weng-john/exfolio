import type { ContractBook } from './api';
import type { FuturesPosition } from './futures';
import {
  contractOf,
  instrumentOfMonth,
  listedContracts,
  nextContract,
  rollSeriesOf,
  timeLeft,
  type ContractMonth,
  type RollSeries,
  type TimeLeft,
} from './rollSeries';
import { rollSpread, type RollSpread } from './rollSpread';
import { getSettings, type AppData, type ID, type ISODate, type RollRule } from './types';

// Which open positions need rolling today, and why.

/** Remind this many trading days before expiry, and warn from this many. */
export const DEFAULT_ROLL_RULE = { noticeDays: 5, urgentDays: 3 } as const;

export type EffectiveRollRule = Required<Pick<RollRule, 'noticeDays' | 'urgentDays'>> & RollRule;

export function rollRuleOf(data: AppData, seriesId: ID): EffectiveRollRule {
  return { ...DEFAULT_ROLL_RULE, ...getSettings(data).alerts.rollRules?.[seriesId] };
}

/** Tradable prices by quote symbol. */
export type ContractBooks = ReadonlyMap<string, ContractBook>;

export type RollReason = 'expired' | 'urgent' | 'soon' | 'price' | 'undated';

export interface RollTodo {
  position: FuturesPosition;
  series: RollSeries;
  /** `undefined` when nothing needs doing yet. */
  reason?: RollReason;
  left?: TimeLeft;
  /** The month it rolls to, and the user's instrument for it if created. */
  target?: ContractMonth;
  targetInstrumentId?: ID;
  spread?: RollSpread;
  /** The month held, when its expiry is that month's own. */
  near?: ContractMonth;
  /** When the older of the two prices behind `spread` was read. */
  pricedAt?: string;
}

const ORDER: Record<RollReason, number> = { expired: 0, urgent: 1, soon: 2, price: 3, undated: 4 };

/** Whether a book is recent enough to act on, by the user's own staleness limit. */
export function bookIsFresh(
  book: Pick<ContractBook, 'at'>,
  now: number,
  staleMinutes: number,
): boolean {
  return now - Date.parse(book.at) <= staleMinutes * 60_000;
}

/**
 * Every open position in a series that rolls, most pressing first. Positions
 * with nothing to do are included without a `reason`.
 */
export function rollTodos(
  data: AppData,
  positions: FuturesPosition[],
  today: ISODate,
  books: ContractBooks = new Map(),
  now: number = Date.now(),
): RollTodo[] {
  const todos: RollTodo[] = [];
  for (const position of positions) {
    const series = rollSeriesOf(position.seriesId);
    if (!series || position.type !== 'future') continue;
    if (!position.expiry) {
      todos.push({ position, series, reason: 'undated' });
      continue;
    }
    const rule = rollRuleOf(data, series.id);
    const left = timeLeft(series, today, position.expiry);
    const target = nextContract(series, position.expiry, today);
    const current = contractOf(series, position.expiry.slice(0, 7));
    const direction = position.contracts > 0 ? 'long' : 'short';
    // A weekly contract, or a mistyped date, is not the month its name suggests.
    const monthly = current.expiry === position.expiry;
    const nearBook = monthly ? books.get(current.quoteSymbol) : undefined;
    const farBook = target && books.get(target.quoteSymbol);
    let spread =
      target &&
      rollSpread(
        direction,
        { expiry: position.expiry, book: nearBook },
        { expiry: target.expiry, book: farBook },
      );

    if (spread && !monthly) spread = { days: spread.days, problem: '到期日不是這個月份的規定日期' };

    // A price reminder is for the front month only: a later month has no
    // reason to roll yet, however cheap the next one is.
    const front = listedContracts(series, today)[0];
    const staleMinutes = getSettings(data).alerts.staleQuoteMinutes;
    const cheap =
      rule.maxAnnualCost !== undefined &&
      spread?.annualCost !== undefined &&
      spread.annualCost <= rule.maxAnnualCost &&
      current.month === front.month &&
      bookIsFresh(nearBook!, now, staleMinutes) &&
      bookIsFresh(farBook!, now, staleMinutes);

    const reason: RollReason | undefined =
      position.expiry < today
        ? 'expired'
        : left.count <= rule.urgentDays
          ? 'urgent'
          : left.count <= rule.noticeDays
            ? 'soon'
            : cheap
              ? 'price'
              : undefined;
    todos.push({
      position,
      series,
      reason,
      left,
      target,
      targetInstrumentId: target && instrumentOfMonth(data.instruments, target)?.id,
      spread,
      near: monthly ? current : undefined,
      pricedAt: [nearBook?.at, farBook?.at].filter((at) => at !== undefined).sort()[0],
    });
  }
  return todos.sort(
    (a, b) =>
      (a.reason ? ORDER[a.reason] : 9) - (b.reason ? ORDER[b.reason] : 9) ||
      (a.position.expiry ?? '9').localeCompare(b.position.expiry ?? '9'),
  );
}
