import { getSettings, type AppData, type ID, type Instrument, type ISODate } from './types';
import type { RolloverRecord, Transaction } from './types';

// Finds rolls among recorded trades: on one day, a position in one contract
// month reduced and the same position opened in a later month of the series.
// Nothing found here counts as a roll until the user says so.

export interface RollLeg {
  instrument: Instrument;
  /** Contracts traded on the leg's side that day, always positive. */
  quantity: number;
  /** Quantity-weighted price. */
  price: number;
  fee: number;
  tax: number;
  transactionIds: ID[];
}

export interface RollMatch {
  key: string;
  date: ISODate;
  accountId: ID;
  bucket: ID;
  seriesId: ID;
  from: RollLeg;
  to: RollLeg;
  /** Signed contracts rolled: negative for a short position. */
  quantity: number;
  /** What keeps this from being a plain roll. Empty when everything agrees. */
  issues: string[];
}

/** Contracts of each trade that no recorded roll has taken yet. */
function freeQuantities(data: AppData): Map<ID, number> {
  const free = new Map(data.transactions.map((t) => [t.id, t.quantity ?? 0]));
  const instrumentOf = new Map(data.transactions.map((t) => [t.id, t.instrumentId]));
  for (const roll of data.rollovers) {
    for (const instrumentId of [roll.fromInstrumentId, roll.toInstrumentId]) {
      let left = Math.abs(roll.quantity);
      for (const id of roll.transactionIds ?? []) {
        if (instrumentOf.get(id) !== instrumentId) continue;
        const taken = Math.min(left, free.get(id) ?? 0);
        free.set(id, (free.get(id) ?? 0) - taken);
        left -= taken;
      }
    }
  }
  return free;
}

function legOf(instrument: Instrument, trades: Transaction[], free: Map<ID, number>): RollLeg {
  // Fees count for the free part of a trade only.
  const sum = (value: (t: Transaction) => number) =>
    trades.reduce((s, t) => s + (value(t) * free.get(t.id)!) / t.quantity!, 0);
  const quantity = sum((t) => t.quantity!);
  return {
    instrument,
    quantity,
    price: sum((t) => (t.price ?? 0) * t.quantity!) / quantity,
    fee: sum((t) => t.fee ?? 0),
    tax: sum((t) => t.tax ?? 0),
    transactionIds: trades.map((t) => t.id).sort(),
  };
}

const signed = (t: Transaction) => (t.type === 'buy' ? 1 : -1) * (t.quantity ?? 0);

/** Possible rolls not yet recorded or ruled out, newest first. */
export function findRollMatches(data: AppData): RollMatch[] {
  const instruments = new Map(
    data.instruments.filter((i) => i.type === 'future' && i.seriesId).map((i) => [i.id, i]),
  );
  const free = freeQuantities(data);
  const isFree = (t: Transaction) => free.get(t.id)! > 1e-9;
  const ignored = new Set(getSettings(data).ignoredRolls ?? []);
  const trades = data.transactions
    .filter(
      (t) =>
        (t.type === 'buy' || t.type === 'sell') &&
        instruments.has(t.instrumentId ?? '') &&
        (t.quantity ?? 0) > 0,
    )
    .sort((a, b) => a.date.localeCompare(b.date));

  // One group per account, strategy, series and day.
  const days = new Map<string, Transaction[]>();
  for (const t of trades) {
    const { seriesId } = instruments.get(t.instrumentId!)!;
    const key = [t.date, t.accountId, t.bucket, seriesId].join('|');
    days.set(key, [...(days.get(key) ?? []), t]);
  }

  /** Signed position at the start of the day being looked at. */
  const held = new Map<string, number>();
  const matches: RollMatch[] = [];
  for (const day of days.values()) {
    const { date, accountId, bucket } = day[0];
    const positionKey = (id: ID) => [accountId, bucket, id].join('|');
    const byInstrument = new Map<ID, Transaction[]>();
    for (const t of day)
      byInstrument.set(t.instrumentId!, [...(byInstrument.get(t.instrumentId!) ?? []), t]);

    for (const [fromId, fromTrades] of byInstrument) {
      const before = held.get(positionKey(fromId)) ?? 0;
      if (!before) continue;
      const direction = Math.sign(before);
      const from = instruments.get(fromId)!;
      const closing = fromTrades.filter((t) => Math.sign(signed(t)) !== direction);
      const freeClosing = closing.filter(isFree);
      if (!freeClosing.length) continue;

      const targets = [...byInstrument].flatMap(([toId, toTrades]) => {
        const to = instruments.get(toId)!;
        // Rolling goes to a later month. A contract without a date could be any.
        const later = !from.expiry || !to.expiry || to.expiry > from.expiry;
        const opening = toTrades.filter((t) => Math.sign(signed(t)) === direction && isFree(t));
        const against = Math.sign(held.get(positionKey(toId)) ?? 0) === -direction;
        return toId !== fromId && later && !against && opening.length
          ? [{ to, toTrades, opening }]
          : [];
      });
      for (const { to, toTrades, opening } of targets) {
        const fromLeg = legOf(from, freeClosing, free);
        const toLeg = legOf(to, opening, free);
        const size = Math.min(fromLeg.quantity, toLeg.quantity, Math.abs(before));
        const key = [fromLeg.transactionIds[0], toLeg.transactionIds[0]].join('|');
        if (ignored.has(key)) continue;
        const issues: string[] = [];
        if (fromLeg.quantity !== toLeg.quantity || size !== fromLeg.quantity)
          issues.push(
            `口數不同：平倉 ${fromLeg.quantity} 口、開倉 ${toLeg.quantity} 口，只會記 ${size} 口`,
          );
        if (targets.length > 1) issues.push('同一天開了多個月份，請確認是哪一組');
        if (closing.length < fromTrades.length || opening.length < toTrades.length)
          issues.push('同一天還有其他買賣，請確認這幾筆是轉倉');
        if (!from.expiry || !to.expiry) issues.push('有一邊沒有填到期日，無法確認先後');
        matches.push({
          key,
          date,
          accountId,
          bucket,
          seriesId: from.seriesId!,
          from: fromLeg,
          to: toLeg,
          quantity: size * direction,
          issues,
        });
      }
    }
    for (const t of day) {
      const key = positionKey(t.instrumentId!);
      held.set(key, (held.get(key) ?? 0) + signed(t));
    }
  }
  // Two months closed into one: each pairing alone looks plain.
  for (const match of matches) {
    const rivals = matches.filter(
      (m) => m !== match && m.to.transactionIds[0] === match.to.transactionIds[0],
    );
    if (rivals.length) match.issues.push('同一天平了多個月份，請確認是哪一組');
  }
  return matches.sort((a, b) => b.date.localeCompare(a.date));
}

/** The record that turns a confirmed match into a roll. The trades stay as they are. */
export function matchToRollover(match: RollMatch): RolloverRecord {
  const size = Math.abs(match.quantity);
  const share = (leg: RollLeg) => ((leg.fee + leg.tax) * size) / leg.quantity;
  return {
    id: `match-${match.key}`,
    date: match.date,
    accountId: match.accountId,
    bucket: match.bucket,
    seriesId: match.seriesId,
    fromInstrumentId: match.from.instrument.id,
    toInstrumentId: match.to.instrument.id,
    quantity: match.quantity,
    closePrice: match.from.price,
    openPrice: match.to.price,
    fee: share(match.from) + share(match.to),
    transactionIds: [...match.from.transactionIds, ...match.to.transactionIds],
    note: '由既有交易配對，經使用者確認',
  };
}
