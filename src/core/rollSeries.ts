import { addDays, daysBetween, daysInMonth } from './dates';
import {
  taifexCalendarKnown,
  taifexTradingDayFrom,
  taifexTradingDaysUntil,
  weekday,
} from './tradingCalendar';
import type { ID, Instrument, ISODate, QuoteSource } from './types';

// Futures that expire and have to be rolled: which contract months are
// listed, when each expires, and what its quote is called.
//
// TAIFEX rules (last trading day: third Wednesday of the month, or the next
// business day; listed months) come from the exchange's contract pages:
//   index futures      https://www.taifex.com.tw/cht/2/tX
//   ETF futures        https://www.taifex.com.tw/cht/2/sTF
//   small 0050 (SR)    https://www.taifex.com.tw/cht/2/stockLists
// Binance delivery contracts expire on the last Friday of the quarter month.
// That rule is inferred from the announced 1225, 0326 and 0625 contracts, as
// Binance's own specification could not be read when this was written.

export interface RollSeries {
  /** Equals the `seriesId` of the instruments that belong to it. */
  id: ID;
  /** The exchange's product code (TXF) or trading pair (BTCUSDT). */
  product: string;
  symbol: string;
  name: string;
  source: Extract<QuoteSource, 'taifex' | 'binance_futures'>;
  /** Consecutive months listed before the quarterly ones (TAIFEX only). */
  nearMonths: number;
  /** Fields of a contract created for this series when none exists yet. */
  template: Pick<
    Instrument,
    'type' | 'exchange' | 'currency' | 'indexId' | 'leverage' | 'multiplier' | 'lotSize'
  >;
}

const taifex = (
  symbol: string,
  product: string,
  name: string,
  indexId: ID,
  multiplier: number,
  nearMonths: number,
): RollSeries => ({
  id: `fut_${symbol}`,
  product,
  symbol,
  name,
  source: 'taifex',
  nearMonths,
  template: {
    type: 'future',
    exchange: 'TAIFEX',
    currency: 'TWD',
    indexId,
    leverage: 1,
    multiplier,
    lotSize: 1,
  },
});

const delivery = (product: string, name: string, indexId: ID): RollSeries => ({
  id: `dlv_${product}`,
  product,
  symbol: product,
  name,
  source: 'binance_futures',
  nearMonths: 0,
  template: {
    type: 'future',
    exchange: 'Binance',
    currency: 'USDT',
    indexId,
    leverage: 1,
    multiplier: 1,
    lotSize: 0.001,
  },
});

export const ROLL_SERIES: RollSeries[] = [
  taifex('TX', 'TXF', '臺股期貨', 'taiex', 200, 3),
  taifex('MTX', 'MXF', '小型臺指期貨', 'taiex', 50, 3),
  taifex('TMF', 'TMF', '微型臺指期貨', 'taiex', 10, 3),
  taifex('SRF', 'SRF', '小型元大台灣50ETF期貨', 'tw50', 1000, 2),
  delivery('BTCUSDT', 'BTC 交割合約', 'btc'),
  delivery('ETHUSDT', 'ETH 交割合約', 'eth'),
];

export function rollSeriesOf(seriesId: ID | undefined): RollSeries | undefined {
  return ROLL_SERIES.find((s) => s.id === seriesId);
}

export interface ContractMonth {
  seriesId: ID;
  /** YYYY-MM */
  month: string;
  expiry: ISODate;
  /** False when a holiday could still move the date: that year's calendar is not known. */
  expiryCertain: boolean;
  source: RollSeries['source'];
  quoteSymbol: string;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** `month` (YYYY-MM) shifted by whole months. */
function addMonths(month: string, count: number): string {
  const [year, number] = month.split('-').map(Number);
  const index = year * 12 + (number - 1) + count;
  return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}`;
}

function thirdWednesday(month: string): ISODate {
  const first = `${month}-01`;
  return addDays(first, ((3 - weekday(first) + 7) % 7) + 14);
}

function lastFriday(month: string): ISODate {
  const [year, number] = month.split('-').map(Number);
  const last = `${month}-${pad(daysInMonth(year, number))}`;
  return addDays(last, -((weekday(last) - 5 + 7) % 7));
}

/** The contract of one month, whether or not it is listed yet. */
export function contractOf(series: RollSeries, month: string): ContractMonth {
  const base = { seriesId: series.id, month, source: series.source };
  if (series.source === 'binance_futures') {
    const expiry = lastFriday(month);
    const code = expiry.slice(2).replaceAll('-', '');
    return { ...base, expiry, expiryCertain: true, quoteSymbol: `${series.product}_${code}` };
  }
  const rule = thirdWednesday(month);
  // Contract ids carry a month letter (A = January) and the year's last digit.
  const letter = String.fromCharCode(64 + Number(month.slice(5)));
  return {
    ...base,
    expiry: taifexTradingDayFrom(rule),
    expiryCertain: taifexCalendarKnown(rule),
    quoteSymbol: `${series.product}${letter}${month[3]}-F`,
  };
}

const QUARTER_MONTHS = ['03', '06', '09', '12'];

/** Contract months trading on `today`, nearest first. */
export function listedContracts(series: RollSeries, today: ISODate): ContractMonth[] {
  // A contract still trades on its last trading day.
  let month = today.slice(0, 7);
  while (contractOf(series, month).expiry < today) month = addMonths(month, 1);
  const months: string[] = [];
  for (let i = 0; i < series.nearMonths; i++) months.push(addMonths(month, i));
  // TAIFEX lists three quarterly months beyond the near ones, Binance two.
  const quarters = series.source === 'taifex' ? 3 : 2;
  let next = addMonths(month, series.nearMonths);
  for (let found = 0; found < quarters; next = addMonths(next, 1)) {
    if (!QUARTER_MONTHS.includes(next.slice(5))) continue;
    months.push(next);
    found++;
  }
  return months.map((m) => contractOf(series, m));
}

/** The first listed month expiring after `expiry`: where that contract rolls to. */
export function nextContract(
  series: RollSeries,
  expiry: ISODate,
  today: ISODate,
): ContractMonth | undefined {
  return listedContracts(series, today).find((c) => c.expiry > expiry);
}

export interface TimeLeft {
  /** Negative once the contract has expired. */
  count: number;
  unit: '個交易日' | '天';
  /** False when closures between now and expiry are not all known. */
  certain: boolean;
}

/** Trading days left on TAIFEX; calendar days on Binance, which never closes. */
export function timeLeft(series: RollSeries, today: ISODate, expiry: ISODate): TimeLeft {
  if (series.source === 'binance_futures')
    return { count: daysBetween(today, expiry), unit: '天', certain: true };
  return {
    count: taifexTradingDaysUntil(today, expiry),
    unit: '個交易日',
    certain: taifexCalendarKnown(today) && taifexCalendarKnown(expiry),
  };
}

/** The user's instrument for a contract month, if they have created one. */
export function instrumentOfMonth(
  instruments: Instrument[],
  contract: Pick<ContractMonth, 'seriesId' | 'month'>,
): Instrument | undefined {
  return instruments.find(
    (i) => i.seriesId === contract.seriesId && i.expiry?.slice(0, 7) === contract.month,
  );
}

/**
 * A new instrument for one contract month. Margins and other details carry
 * over from an existing contract of the series; expiry and quote symbol are
 * always this month's own, so a far month is never priced as the near one.
 */
export function contractInstrument(
  series: RollSeries,
  contract: ContractMonth,
  instruments: Instrument[],
): Instrument {
  const siblings = instruments.filter((i) => i.seriesId === series.id);
  const like = siblings.find((i) => i.initialMargin !== undefined) ?? siblings[0];
  const code = contract.month.replace('-', '');
  let id = `${series.id}_${code}`;
  while (instruments.some((i) => i.id === id)) id = `${id}_1`;
  return {
    settlement: 'cash',
    ...series.template,
    ...like,
    id,
    symbol: `${series.symbol}-${code}`,
    name: `${series.name} ${contract.month}`,
    seriesId: series.id,
    expiry: contract.expiry,
    quoteSource: contract.source,
    quoteSymbol: contract.quoteSymbol,
    active: true,
  };
}

/** What an instrument's expiry or quote symbol should be, when it differs from the rule. */
export function contractMismatch(
  instrument: Instrument,
): { expiry?: ISODate; quoteSymbol?: string } | undefined {
  const series = rollSeriesOf(instrument.seriesId);
  if (!series || !instrument.expiry) return undefined;
  const contract = contractOf(series, instrument.expiry.slice(0, 7));
  const expiry = contract.expiry !== instrument.expiry ? contract.expiry : undefined;
  const wrongQuote =
    instrument.quoteSource === series.source && instrument.quoteSymbol !== contract.quoteSymbol;
  if (!expiry && !wrongQuote) return undefined;
  return { expiry, quoteSymbol: wrongQuote ? contract.quoteSymbol : undefined };
}
