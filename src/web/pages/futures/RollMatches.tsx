import {
  findRollMatches,
  getSettings,
  matchToRollover,
  type AppData,
  type RollMatch,
} from '@core/index';
import { useMemo } from 'react';
import { Badge, Card } from '../../components/ui';
import { fmtMoney, fmtNum } from '../../format';
import { upsertRow } from '../../store';
import './futures.css';

interface Props {
  data: AppData;
  /** Show only rolls that include one of these transactions. */
  among?: ReadonlySet<string>;
}

/** Trades that look like rolls, each waiting for the user to say whether it is one. */
export function RollMatches({ data, among }: Props) {
  const matches = useMemo(() => {
    const all = findRollMatches(data);
    if (!among) return all;
    return all.filter((m) =>
      [...m.from.transactionIds, ...m.to.transactionIds].some((id) => among.has(id)),
    );
  }, [data, among]);
  if (!matches.length) return null;

  const ignore = (match: RollMatch) => {
    const settings = getSettings(data);
    upsertRow('settings', {
      ...settings,
      ignoredRolls: [...(settings.ignoredRolls ?? []), match.key],
    });
  };
  const accountName = (id: string) => data.accounts.find((a) => a.id === id)?.name ?? id;

  return (
    <Card title="這些交易是轉倉嗎？">
      <p className="muted futures-intro">
        確認後會列入轉倉成本統計。交易本身不會改變，持倉和損益也不受影響。
      </p>
      <ul className="roll-todos">
        {matches.map((match) => {
          const { from, to } = match;
          const long = match.quantity > 0;
          const size = Math.abs(match.quantity);
          const points = (to.price - from.price) * Math.sign(match.quantity);
          const amount = Math.abs(points) * size * from.instrument.multiplier;
          return (
            <li key={match.key}>
              <div className="roll-todo-main">
                <p className="roll-todo-title">
                  {match.issues.length > 0 && <Badge tone="warn">請核對</Badge>}
                  <strong>
                    {from.instrument.symbol} → {to.instrument.symbol}
                  </strong>
                  <span className="muted">
                    {match.date} · {long ? '多單' : '空單'} {fmtNum(size)} 口 ·{' '}
                    {accountName(match.accountId)}
                  </span>
                </p>
                <p>
                  平倉 {fmtNum(from.price)}、開倉 {fmtNum(to.price)}，價差
                  {points < 0 ? '收到 ' : '付出 '}
                  <strong>{fmtNum(Math.abs(points))}</strong> 點（
                  {fmtMoney(amount, from.instrument.currency)}）
                </p>
                {match.issues.map((issue) => (
                  <p key={issue} className="roll-issue">
                    {issue}
                  </p>
                ))}
              </div>
              <div className="roll-todo-actions">
                <button onClick={() => ignore(match)}>不是轉倉</button>
                <button
                  className="primary"
                  onClick={() => upsertRow('rollovers', matchToRollover(match))}
                >
                  是轉倉
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
