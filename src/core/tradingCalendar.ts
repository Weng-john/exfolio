import { addDays } from './dates';
import type { ISODate } from './types';

// Trading days of the Taiwan Futures Exchange (TAIFEX) for domestic products.
//
// Weekdays on which the exchange is closed, read from its yearly calendars:
//   https://www.taifex.com.tw/file/taifex/CHINESE/4/2026Calendar.pdf
//   https://www.taifex.com.tw/file/taifex/CHINESE/4/2027Calendar.pdf
// The calendars mark closures by cell colour only; they were extracted by
// colour and checked against the marked last trading days. A typhoon closure
// is never known in advance. Add a year here when its calendar is published.

const CLOSED_WEEKDAYS: Record<string, string[]> = {
  '2026': [
    '01-01',
    '02-12',
    '02-13',
    '02-16',
    '02-17',
    '02-18',
    '02-19',
    '02-20',
    '02-27',
    '04-03',
    '04-06',
    '05-01',
    '06-19',
    '09-25',
    '09-28',
    '10-09',
    '10-26',
    '12-25',
  ],
  '2027': [
    '01-01',
    '02-02',
    '02-03',
    '02-04',
    '02-05',
    '02-08',
    '02-09',
    '02-10',
    '03-01',
    '04-05',
    '04-06',
    '04-30',
    '06-09',
    '09-15',
    '09-28',
    '10-11',
    '10-25',
    '12-24',
    '12-31',
  ],
};

/** Whether the closures of this date's year are known, not just its weekends. */
export function taifexCalendarKnown(date: ISODate): boolean {
  return date.slice(0, 4) in CLOSED_WEEKDAYS;
}

/** 0 = Sunday … 6 = Saturday, independent of the machine's time zone. */
export function weekday(date: ISODate): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** In a year without a known calendar, every weekday counts as a trading day. */
export function isTaifexTradingDay(date: ISODate): boolean {
  const day = weekday(date);
  if (day === 0 || day === 6) return false;
  return !CLOSED_WEEKDAYS[date.slice(0, 4)]?.includes(date.slice(5));
}

/** The date itself when it trades, else the next day that does. */
export function taifexTradingDayFrom(date: ISODate): ISODate {
  let day = date;
  while (!isTaifexTradingDay(day)) day = addDays(day, 1);
  return day;
}

/**
 * Trading days after `from`, up to and including `to`: 0 on the last trading
 * day itself, 1 on the trading day before it. Negative once `to` is past.
 */
export function taifexTradingDaysUntil(from: ISODate, to: ISODate): number {
  if (to < from) return -taifexTradingDaysUntil(to, from);
  let count = 0;
  for (let day = addDays(from, 1); day <= to; day = addDays(day, 1)) {
    if (isTaifexTradingDay(day)) count++;
  }
  return count;
}
