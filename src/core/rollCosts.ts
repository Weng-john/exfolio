import { daysBetween } from './dates';
import { FxTable } from './fx';
import { getSettings, type AppData, type Currency, type ID, type RolloverRecord } from './types';

// What the recorded rolls have cost: the price difference between the two
// months, apart from the fees and taxes of the two trades.

export interface RollCost {
  record: RolloverRecord;
  seriesName: string;
  fromSymbol: string;
  toSymbol: string;
  currency: Currency;
  /** Points per contract, positive when the roll was paid for. */
  points: number;
  /** In `currency`. */
  spreadCost: number;
  fee: number;
  tax: number;
  /** `points` as a yearly rate of the close price; needs both expiries. */
  annualCost?: number;
}

/** A contract's name without its month: 微型臺指期貨 2027-02 → 微型臺指期貨. */
export const seriesNameOf = (name: string) => name.replace(/\s+\d{4}-\d{2}$/, '');

/** Every recorded roll whose contracts still exist, newest first. */
export function rollCosts(data: AppData): RollCost[] {
  const instruments = new Map(data.instruments.map((i) => [i.id, i]));
  const transactions = new Map(data.transactions.map((t) => [t.id, t]));
  const costs: RollCost[] = [];
  for (const record of data.rollovers) {
    const from = instruments.get(record.fromInstrumentId);
    const to = instruments.get(record.toInstrumentId);
    if (!from || !to || !record.quantity) continue;
    const size = Math.abs(record.quantity);
    // Fees come from the linked trades, in proportion when those are larger
    // than the roll; a record without trades only has one combined figure.
    let fee = 0;
    let tax = 0;
    let linked = false;
    for (const id of [from.id, to.id]) {
      const leg = (record.transactionIds ?? [])
        .map((txId) => transactions.get(txId))
        .filter((t) => t?.instrumentId === id);
      const traded = leg.reduce((s, t) => s + (t!.quantity ?? 0), 0);
      if (!traded) continue;
      linked = true;
      const share = Math.min(1, size / traded);
      fee += share * leg.reduce((s, t) => s + (t!.fee ?? 0), 0);
      tax += share * leg.reduce((s, t) => s + (t!.tax ?? 0), 0);
    }
    if (!linked) fee = record.fee ?? 0;
    const points = (record.openPrice - record.closePrice) * Math.sign(record.quantity);
    const days = from.expiry && to.expiry ? daysBetween(from.expiry, to.expiry) : 0;
    costs.push({
      record,
      seriesName: seriesNameOf(from.name),
      fromSymbol: from.symbol,
      toSymbol: to.symbol,
      currency: from.currency,
      points,
      spreadCost: points * from.multiplier * size,
      fee,
      tax,
      annualCost:
        days > 0 && record.closePrice > 0 ? (points / record.closePrice) * (365 / days) : undefined,
    });
  }
  return costs.sort((a, b) => b.record.date.localeCompare(a.record.date));
}

/** All money in the portfolio's base currency, at the current exchange rate. */
export interface RollCostSum {
  rolls: number;
  contracts: number;
  spreadCost: number;
  fee: number;
  tax: number;
  total: number;
}

export interface RollCostRow extends RollCostSum {
  seriesId: ID;
  seriesName: string;
}

export interface RollCostYear {
  year: string;
  rows: RollCostRow[];
  total: RollCostSum;
  /** Rolls left out because their currency has no exchange rate. */
  unconverted: number;
}

const emptySum = (): RollCostSum => ({
  rolls: 0,
  contracts: 0,
  spreadCost: 0,
  fee: 0,
  tax: 0,
  total: 0,
});

function addCost(sum: RollCostSum, cost: RollCost, rate: number) {
  sum.rolls++;
  sum.contracts += Math.abs(cost.record.quantity);
  sum.spreadCost += cost.spreadCost * rate;
  sum.fee += cost.fee * rate;
  sum.tax += cost.tax * rate;
  sum.total += (cost.spreadCost + cost.fee + cost.tax) * rate;
}

/** Roll costs by calendar year and series, latest year first. */
export function rollCostsByYear(data: AppData, costs = rollCosts(data)): RollCostYear[] {
  const base = getSettings(data).baseCurrency;
  const fx = new FxTable(data.fxRates);
  const years = new Map<string, RollCostYear>();
  for (const cost of costs) {
    const year = cost.record.date.slice(0, 4);
    const entry = years.get(year) ?? { year, rows: [], total: emptySum(), unconverted: 0 };
    years.set(year, entry);
    const rate = fx.rate(cost.currency, base);
    if (rate === undefined) {
      entry.unconverted++;
      continue;
    }
    const { seriesId } = cost.record;
    let row = entry.rows.find((r) => r.seriesId === seriesId);
    if (!row) {
      row = { seriesId, seriesName: cost.seriesName, ...emptySum() };
      entry.rows.push(row);
    }
    addCost(row, cost, rate);
    addCost(entry.total, cost, rate);
  }
  return [...years.values()].sort((a, b) => b.year.localeCompare(a.year));
}
