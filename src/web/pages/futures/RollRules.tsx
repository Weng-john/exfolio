import { useState } from 'react';
import {
  DEFAULT_ROLL_RULE,
  getSettings,
  ROLL_SERIES,
  rollRuleOf,
  type AppData,
  type RollRule,
} from '@core/index';
import { Toast } from '../../components/Primitives';
import { upsertRow } from '../../store';
import { optionalNumber } from './shared';

interface Draft {
  cost: string;
  notice: string;
  urgent: string;
}

/** Percent text without floating-point tails: 0.035 → "3.5". */
const percentText = (rate?: number) =>
  rate === undefined ? '' : String(Number((rate * 100).toFixed(4)));

const isDayCount = (n: number | undefined): n is number =>
  n !== undefined && Number.isInteger(n) && n >= 0;

/** Reminder conditions of each series: yearly cost, and days before expiry. */
export function RollRules({ data }: { data: AppData }) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(
      ROLL_SERIES.map((s) => {
        const rule = rollRuleOf(data, s.id);
        const draft: Draft = {
          cost: percentText(rule.maxAnnualCost),
          notice: String(rule.noticeDays),
          urgent: String(rule.urgentDays),
        };
        return [s.id, draft];
      }),
    ),
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);

  const edit = (id: string, patch: Partial<Draft>) => {
    setSaved(false);
    setDrafts((all) => ({ ...all, [id]: { ...all[id], ...patch } }));
  };

  const save = () => {
    const problems: string[] = [];
    const rules: Record<string, RollRule> = {};
    for (const s of ROLL_SERIES) {
      const draft = drafts[s.id];
      const percent = optionalNumber(draft.cost);
      const notice = optionalNumber(draft.notice);
      const urgent = optionalNumber(draft.urgent);
      if (draft.cost.trim() && percent === undefined) problems.push(`${s.name}：年化成本要填數字`);
      if (!isDayCount(notice) || !isDayCount(urgent)) {
        problems.push(`${s.name}：天數要填 0 以上的整數`);
      } else if (urgent > notice) {
        problems.push(`${s.name}：警示天數不能比提醒天數多`);
      } else {
        const rule: RollRule = {
          ...(percent !== undefined && { maxAnnualCost: percent / 100 }),
          ...(notice !== DEFAULT_ROLL_RULE.noticeDays && { noticeDays: notice }),
          ...(urgent !== DEFAULT_ROLL_RULE.urgentDays && { urgentDays: urgent }),
        };
        if (Object.keys(rule).length) rules[s.id] = rule;
      }
    }
    setErrors(problems);
    if (problems.length) return setSaved(false);
    const settings = getSettings(data);
    upsertRow('settings', { ...settings, alerts: { ...settings.alerts, rollRules: rules } });
    setSaved(true);
  };

  return (
    <>
      <p className="muted">
        年化成本小於或等於門檻時提醒；留空表示不看價差，只依到期日提醒。臺灣期交所商品以交易日計算，Binance
        以日曆天計算。
      </p>
      <div className="table-wrap" role="region" aria-label="轉倉提醒條件" tabIndex={0}>
        <table className="futures-table stack-table">
          <thead>
            <tr>
              <th>商品</th>
              <th>年化成本門檻（%）</th>
              <th>到期前幾天提醒</th>
              <th>到期前幾天警示</th>
            </tr>
          </thead>
          <tbody>
            {ROLL_SERIES.map((s) => (
              <tr key={s.id}>
                <td>{s.name}</td>
                <td>
                  <input
                    type="number"
                    step="any"
                    placeholder="不提醒"
                    aria-label={`${s.name} 年化成本門檻`}
                    value={drafts[s.id].cost}
                    onChange={(e) => edit(s.id, { cost: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    type="number"
                    min={0}
                    aria-label={`${s.name} 提醒天數`}
                    value={drafts[s.id].notice}
                    onChange={(e) => edit(s.id, { notice: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    type="number"
                    min={0}
                    aria-label={`${s.name} 警示天數`}
                    value={drafts[s.id].urgent}
                    onChange={(e) => edit(s.id, { urgent: e.target.value })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {errors.length > 0 && (
        <div className="notice futures-error" role="alert">
          {errors.map((e) => (
            <div key={e}>{e}</div>
          ))}
        </div>
      )}
      <button className="primary" onClick={save}>
        儲存提醒條件
      </button>
      {saved && (
        <Toast tone="ok" message="已套用轉倉提醒條件。" onDismiss={() => setSaved(false)} />
      )}
    </>
  );
}
