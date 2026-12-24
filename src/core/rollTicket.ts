import type { ContractMonth, RollSeries } from './rollSeries';
import type { RollDirection, RollSpread } from './rollSpread';

// A roll written out for the user to key in at their broker. This site sends
// no orders; the text only says what to trade and how much the spread may cost.

/** Smallest price step, from the pages tX, mTX, tMF and sTF of https://www.taifex.com.tw/cht/2/. */
export function tickSize(series: RollSeries, price: number): number | undefined {
  if (series.source !== 'taifex') return undefined;
  if (series.id !== 'fut_SRF') return 1;
  return price < 50 ? 0.01 : 0.05;
}

const tidy = (n: number) => Number(n.toFixed(6));

/**
 * Most points a roll may cost to stay within a yearly rate, rounded down to a
 * price step so that the limit is never looser than the rate.
 */
export function maxRollCost(
  series: RollSeries,
  closePrice: number,
  days: number,
  maxAnnualCost: number,
): number {
  const exact = (maxAnnualCost * closePrice * days) / 365;
  const tick = tickSize(series, closePrice) ?? 0.01;
  return tidy(Math.floor(tidy(exact / tick)) * tick);
}

export interface TicketInput {
  series: RollSeries;
  direction: RollDirection;
  contracts: number;
  near: ContractMonth;
  far: ContractMonth;
  spread?: RollSpread;
  /** When and in which session the prices were read, in words. */
  pricedAt?: string;
  /** False when the prices are too old to show. */
  fresh: boolean;
  maxAnnualCost?: number;
}

const number = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 4 });
const percent = (rate: number) => `${Number((rate * 100).toFixed(2))}%`;

/** The order as plain text, one instruction per line. */
export function rollTicket(input: TicketInput): string {
  const { series, near, far, spread, contracts } = input;
  const long = input.direction === 'long';
  const code = (c: ContractMonth) => `${c.month}（${c.quoteSymbol.replace(/-F$/, '')}）`;
  const size = `${number(contracts)} 口`;
  const priced = input.fresh && spread?.closePrice !== undefined && spread.openPrice !== undefined;
  const close = priced ? `，參考${long ? '買' : '賣'}價 ${number(spread.closePrice!)}` : '';
  const open = priced ? `，參考${long ? '賣' : '買'}價 ${number(spread.openPrice!)}` : '';
  const lines = [
    `${series.name}轉倉 ${size}（${long ? '多單' : '空單'}）`,
    `1. ${long ? '賣出' : '買進'} ${size} ${code(near)}平倉${close}`,
    `2. ${long ? '買進' : '賣出'} ${size} ${code(far)}開倉${open}`,
  ];
  if (!priced) {
    const why = spread?.problem ?? (input.fresh ? '沒有報價' : '報價已過期');
    lines.push(`${why}，沒有附價格與價差上限，請看券商報價。`);
  } else {
    // Said as far − near, which is how brokers and quote screens show it.
    const now = tidy(spread.openPrice! - spread.closePrice!);
    lines.push(`目前遠月減近月 ${number(now)} 點`);
    if (input.maxAnnualCost === undefined) {
      lines.push('價差上限：尚未設定年化成本門檻');
    } else {
      const limit = maxRollCost(series, spread.closePrice!, spread.days, input.maxAnnualCost);
      const within = spread.cost! <= limit ? '目前符合' : '目前不符合，先不要轉';
      const bound = long ? `最多 ${number(limit)}` : `至少 ${number(0 - limit)}`;
      lines.push(
        `價差條件：遠月減近月${bound} 點（年化成本 ${percent(input.maxAnnualCost)} 以內），${within}`,
      );
    }
    lines.push(`報價時間 ${input.pricedAt}，下單前請以券商報價為準。`);
  }
  return lines.join('\n');
}
