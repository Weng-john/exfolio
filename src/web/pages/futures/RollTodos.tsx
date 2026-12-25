import type { Account, RollReason, RollTodo } from '@core/index';
import { Badge, Card, Empty } from '../../components/ui';
import { fmtMoney, fmtNum, fmtPct, fmtShortTime } from '../../format';
import { RollTicket } from './RollTicket';

const REASON: Record<RollReason, { tone: 'bad' | 'warn' | 'info'; label: string }> = {
  expired: { tone: 'bad', label: '已到期' },
  urgent: { tone: 'bad', label: '儘快轉倉' },
  soon: { tone: 'warn', label: '該轉倉了' },
  price: { tone: 'info', label: '價差達標' },
  undated: { tone: 'info', label: '沒有月份' },
};

function remaining({ left }: RollTodo): string {
  if (!left) return '';
  if (left.count < 0) return '已過最後交易日';
  if (left.count === 0) return '今天是最後交易日';
  return `剩 ${left.count} ${left.unit}${left.certain ? '' : '（休市日未公布）'}`;
}

interface Props {
  todos: RollTodo[];
  accounts: Account[];
  onPlan: (todo: RollTodo) => void;
}

export function RollTodos({ todos, accounts, onPlan }: Props) {
  const due = todos.filter((t) => t.reason);
  const waiting = todos.filter((t) => !t.reason);
  const accountName = (id: string) => accounts.find((a) => a.id === id)?.name ?? id;

  const cost = ({ spread, position }: RollTodo) => {
    if (!spread) return null;
    if (spread.cost === undefined) return <>價差：{spread.problem}</>;
    const units = Math.abs(position.contracts) * position.multiplier;
    return (
      <>
        {spread.cost < 0 ? '轉倉可收 ' : '轉倉要付 '}
        <strong>{fmtNum(Math.abs(spread.cost))}</strong> 點（約{' '}
        {fmtMoney(Math.abs(spread.cost) * units, position.currency)}），年化成本{' '}
        <strong>{fmtPct(spread.annualCost)}</strong>
      </>
    );
  };

  return (
    <Card title="轉倉待辦">
      {!due.length && <Empty>今天沒有要轉倉的部位。</Empty>}
      {due.length > 0 && (
        <ul className="roll-todos">
          {due.map((todo) => {
            const { position, target, reason } = todo;
            const { tone, label } = REASON[reason!];
            return (
              <li key={position.key}>
                <div className="roll-todo-main">
                  <p className="roll-todo-title">
                    <Badge tone={tone}>{label}</Badge>
                    <strong>{position.symbol}</strong>
                    <span className="muted">
                      {position.contracts > 0 ? '多單' : '空單'}{' '}
                      {fmtNum(Math.abs(position.contracts))} 口 · {accountName(position.accountId)}
                    </span>
                  </p>
                  {reason === 'undated' ? (
                    <p className="muted">
                      這個商品沒有填到期日，所以算不出何時該轉倉。請在下方「合約月份管理」填上你實際持有月份的到期日。
                    </p>
                  ) : (
                    <p>
                      {position.expiry} 到期，{remaining(todo)}
                      {target && <>；轉到 {target.month}</>}。{cost(todo)}
                      {todo.pricedAt && (
                        <span className="muted">（{fmtShortTime(todo.pricedAt)} 的買賣價）</span>
                      )}
                    </p>
                  )}
                </div>
                {target && reason !== 'undated' && (
                  <div className="roll-todo-actions">
                    <RollTicket todo={todo} />
                    <button className="primary" onClick={() => onPlan(todo)}>
                      {todo.targetInstrumentId ? '試算轉倉' : `建立 ${target.month} 並試算`}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {waiting.length > 0 && (
        <p className="muted futures-note">
          還不用轉：{waiting.map((t) => `${t.position.symbol} ${remaining(t)}`).join('、')}
        </p>
      )}
    </Card>
  );
}
