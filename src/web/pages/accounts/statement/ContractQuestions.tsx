import type { ContractQuestion } from '@core/index';
import { Badge } from '../../../components/ui';
import { fmtNum } from '../../../format';
import { TX_LABELS } from '../labels';

interface Props {
  questions: ContractQuestion[];
  onChoice: (key: string, value: string | undefined) => void;
}

/** Futures trades whose contract month the user has to pick, one row at a time. */
export default function ContractQuestions({ questions, onChoice }: Props) {
  if (!questions.length) return null;
  const open = questions.filter((q) => !q.chosen).length;

  /**
   * Unanswered rows that may take the same month: written the same way and on
   * the same side, as the two sides of a roll are never the same month.
   */
  const alike = (from: ContractQuestion) =>
    questions.filter(
      (q) =>
        !q.chosen &&
        q.text === from.text &&
        q.type === from.type &&
        q.options.some((o) => o.value === from.chosen),
    );

  return (
    <div className="si-block">
      <h3>選擇合約月份</h3>
      <p className="si-note">
        這些期貨交易看不出是哪個月份。轉倉時平倉和開倉是不同月份，記錯會互相沖銷，所以請逐筆選擇；沒選的不會匯入。
      </p>
      <div
        className="table-wrap si-table si-questions"
        role="region"
        aria-label="選擇合約月份"
        tabIndex={0}
      >
        <table className="stack-table">
          <thead>
            <tr>
              <th>#</th>
              <th>日期</th>
              <th>對帳單寫法</th>
              <th>買賣</th>
              <th className="num">口數</th>
              <th className="num">價格</th>
              <th>合約月份</th>
            </tr>
          </thead>
          <tbody>
            {questions.map((q) => (
              <tr key={q.key}>
                <td className="muted">{q.rowNumber}</td>
                <td>{q.date}</td>
                <td>
                  {q.text}
                  <span className="si-reason">
                    {q.seriesName}：{q.problem}
                  </span>
                </td>
                <td>{TX_LABELS[q.type]}</td>
                <td className="num">{fmtNum(q.quantity, 4)}</td>
                <td className="num">{fmtNum(q.price, 4)}</td>
                <td>
                  <select
                    aria-label={`第 ${q.rowNumber} 列的合約月份`}
                    value={q.chosen ?? ''}
                    onChange={(e) => onChoice(q.key, e.target.value || undefined)}
                  >
                    <option value="">選擇月份…</option>
                    {q.options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  {q.chosen && alike(q).length > 0 && (
                    <button
                      className="ghost si-alike"
                      onClick={() => alike(q).forEach((o) => onChoice(o.key, q.chosen))}
                    >
                      其餘{TX_LABELS[q.type]}也用這個月份
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="si-note" role="status">
        {open ? <Badge tone="warn">還有 {open} 筆沒選</Badge> : <Badge tone="ok">都選好了</Badge>}
      </p>
    </div>
  );
}
