import { contractOf, listedContracts, ROLL_SERIES, type RollSeries } from './rollSeries';
import type { ISODate } from './types';

// Which futures contract a line of a broker statement is about.
//
// Brokers write contracts in many ways and no list of them exists, so this
// reads the common ones (TMFB7, TMF202702, 微型臺指 2027/02, 微型臺指 116/02,
// a separate month column) and otherwise says that the month is unknown. It
// never falls back to "the nearest month": a roll is two lines that differ
// only in the month.

export interface ContractText {
  series: RollSeries;
  /** YYYY-MM; absent when the text does not settle it. */
  month?: string;
  /** Why there is no month. */
  problem?: string;
}

/** Product codes and Chinese names, the longer names before those they contain. */
const PRODUCTS: Array<{ id: string; codes: string; names: RegExp }> = [
  { id: 'fut_SRF', codes: 'SRF', names: /小型.*(臺灣50|0050)/ },
  { id: 'fut_TMF', codes: 'TMF', names: /微型臺指|微臺/ },
  { id: 'fut_MTX', codes: 'FIMTX|MXF|MTX', names: /小型臺指|小臺/ },
  { id: 'fut_TX', codes: 'FITX|TXF|TX', names: /大型臺指|大臺|臺股期|臺股指數期|臺指期/ },
];

/** The code alone, or followed by a month: `TXO` and `TXN` are other products. */
const codePattern = (codes: string) => new RegExp(`^(?:${codes})(?=$|[^A-Z]|[A-L]\\d(?:$|\\D))`);

const clean = (text: string | undefined) =>
  (text ?? '').normalize('NFKC').toUpperCase().replaceAll('台', '臺').replace(/\s+/g, ' ').trim();

const pad = (n: number | string) => String(n).padStart(2, '0');

/** A month found in a text, with the day too when a whole date was written. */
interface FoundMonth {
  month: string;
  date?: ISODate;
}

function monthIn(text: string, series: RollSeries, tradeDate: ISODate): FoundMonth | undefined {
  const product = PRODUCTS.find((p) => p.id === series.id);
  const letter = text.match(new RegExp(`^(?:${product?.codes})([A-L])(\\d)(?!\\d)`));
  if (letter) {
    // The code has only the year's last digit: the first such year from the trade on.
    let year = Number(tradeDate.slice(0, 4));
    while (year % 10 !== Number(letter[2])) year++;
    return { month: `${year}-${pad(letter[1].charCodeAt(0) - 64)}` };
  }
  const western =
    text.match(/(?<!\d)(20\d\d)(0[1-9]|1[0-2])(\d\d)?(?!\d)/) ??
    text.match(/(?<!\d)(20\d\d)[/\-.年 ](1[0-2]|0?[1-9])(?!\d)(?:[/\-.月](\d{1,2})(?!\d))?/);
  const roc =
    text.match(/(?<!\d)(1[0-4]\d)(0[1-9]|1[0-2])(\d\d)?(?!\d)/) ??
    text.match(/(?<!\d)(1[0-4]\d)[/\-.年 ](1[0-2]|0?[1-9])(?!\d)(?:[/\-.月](\d{1,2})(?!\d))?/);
  const found = western ?? roc;
  if (found) {
    const year = western ? Number(found[1]) : Number(found[1]) + 1911;
    const month = `${year}-${pad(found[2])}`;
    return { month, ...(found[3] && { date: `${month}-${pad(found[3])}` }) };
  }
  // A month without a year is one of those listed when the trade was made.
  const bare = text.match(/(?<!\d)(1[0-2]|0?[1-9])月/) ?? text.match(/^(1[0-2]|0?[1-9])$/);
  if (!bare) return undefined;
  const listed = listedContracts(series, tradeDate).find((c) =>
    c.month.endsWith(`-${pad(bare[1])}`),
  );
  return listed && { month: listed.month };
}

/**
 * The contract named by a statement line, or `undefined` when it is not one of
 * the series that roll. TAIFEX products are only looked for in a futures
 * account: `TX` elsewhere is a stock.
 */
export function readContract(
  row: { symbol?: string; name?: string; contractMonth?: string; date: ISODate },
  futuresAccount: boolean,
): ContractText | undefined {
  const symbol = clean(row.symbol);
  const delivery = symbol.match(/^([A-Z]+USDT)_(\d{6})$/);
  if (delivery) {
    const series = ROLL_SERIES.find((s) => s.id === `dlv_${delivery[1]}`);
    if (!series) return undefined;
    const month = `20${delivery[2].slice(0, 2)}-${delivery[2].slice(2, 4)}`;
    return contractOf(series, month).quoteSymbol === symbol
      ? { series, month }
      : { series, problem: '交割日不是季度合約的日期' };
  }
  if (!futuresAccount) return undefined;
  const name = clean(row.name);
  if (/選擇權|買權|賣權|\bCALL\b|\bPUT\b/.test(`${symbol} ${name}`)) return undefined;
  const product =
    PRODUCTS.find((p) => codePattern(p.codes).test(symbol)) ??
    PRODUCTS.find((p) => p.names.test(symbol) || p.names.test(name));
  if (!product) return undefined;
  const series = ROLL_SERIES.find((s) => s.id === product.id)!;

  const cell = clean(row.contractMonth);
  if (/W\d|週|周/.test(`${symbol} ${name} ${cell}`)) return { series, problem: '看起來是週契約' };
  const found = [cell, symbol, name]
    .map((text) => text && monthIn(text, series, row.date))
    .filter((m): m is FoundMonth => !!m);
  if (!found.length) return { series, problem: '看不出合約月份' };
  const { month } = found[0];
  if (found.some((f) => f.month !== month)) return { series, problem: '各欄寫的合約月份不一致' };
  const { expiry } = contractOf(series, month);
  if (found.some((f) => f.date && f.date !== expiry))
    return { series, problem: '寫的到期日不是該月份的最後交易日' };
  if (expiry < row.date) return { series, problem: '成交日晚於該月份的到期日' };
  return { series, month };
}
