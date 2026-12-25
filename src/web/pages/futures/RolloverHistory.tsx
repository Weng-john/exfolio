import { useMemo } from 'react';
import {
  getSettings,
  rollCosts,
  rollCostsByYear,
  seriesHistory,
  type AppData,
  type RollCostSum,
} from '@core/index';
import { Accordion } from '../../components/Primitives';
import { Card, Empty } from '../../components/ui';
import { fmtMoney, fmtNum, fmtPct } from '../../format';
import { removeRow, upsertRow } from '../../store';

/** What rolling has cost, by year and product, and the rolls behind it. */
export function RolloverHistory({ data }: { data: AppData }) {
  const costs = useMemo(() => rollCosts(data), [data]);
  const years = useMemo(() => rollCostsByYear(data, costs), [data, costs]);
  const settings = getSettings(data);
  const base = settings.baseCurrency;
  const ignored = settings.ignoredRolls?.length ?? 0;
  const unconverted = years.reduce((sum, y) => sum + y.unconverted, 0);
  const unlinked = costs.some((c) => !c.record.transactionIds?.length && c.fee > 0);

  const realized = useMemo(() => {
    const names = new Map(costs.map((c) => [c.record.seriesId, c.seriesName]));
    return [...names].map(([id, name]) => ({
      id,
      name,
      pnl: seriesHistory(data, id).cumulativeRealizedPnl,
    }));
  }, [costs, data]);
  const sumRow = (year: string, name: string, sum: RollCostSum, isTotal = false) => (
    <tr key={`${year}|${name}`} className={isTotal ? 'roll-year-total' : undefined}>
      <td>{year}</td>
      <td>{name}</td>
      <td className="num">{sum.rolls}</td>
      <td className="num">{isTotal ? '—' : fmtNum(sum.contracts)}</td>
      <td className="num">{fmtMoney(sum.spreadCost, base)}</td>
      <td className="num">{fmtMoney(sum.fee, base)}</td>
      <td className="num">{fmtMoney(sum.tax, base)}</td>
      <td className="num">{fmtMoney(sum.total, base)}</td>
    </tr>
  );

  return (
    <Card title="轉倉成本">
      {!costs.length && <Empty>尚未記錄轉倉。</Empty>}
      {costs.length > 0 && (
        <>
          <div className="table-wrap" role="region" aria-label="各年度轉倉成本" tabIndex={0}>
            <table className="futures-table stack-table">
              <thead>
                <tr>
                  <th>年度</th>
                  <th>商品</th>
                  <th className="num">次數</th>
                  <th className="num">口數</th>
                  <th className="num">價差成本</th>
                  <th className="num">手續費</th>
                  <th className="num">稅</th>
                  <th className="num">合計</th>
                </tr>
              </thead>
              <tbody>
                {years.flatMap((y) => [
                  ...y.rows.map((row) => sumRow(y.year, row.seriesName, row)),
                  // Contract sizes differ, so contracts are not added up across products.
                  ...(y.rows.length > 1 ? [sumRow(y.year, '全部商品', y.total, true)] : []),
                ])}
              </tbody>
            </table>
          </div>
          <p className="muted futures-note">
            {realized.map((r) => (
              <span key={r.id} className="futures-sub">
                {r.name}已實現損益（全部交易，含轉倉）{fmtMoney(r.pnl, base)}
              </span>
            ))}
          </p>
          <p className="muted futures-note">
            正數是付出的成本，負數是收到的錢。外幣以目前匯率換算成 {base}。
            {unlinked && '沒有連到交易的紀錄分不出稅，稅會併在手續費。'}
            {unconverted > 0 && `有 ${unconverted} 次轉倉缺少匯率，沒有計入。`}
          </p>
          <Accordion title={`每次轉倉（${costs.length}）`}>
            <div className="table-wrap" role="region" aria-label="每次轉倉" tabIndex={0}>
              <table className="futures-table stack-table">
                <thead>
                  <tr>
                    <th>日期</th>
                    <th>合約</th>
                    <th className="num">口數</th>
                    <th className="num">價差（點）</th>
                    <th className="num">價差成本</th>
                    <th className="num">費用與稅</th>
                    <th className="num">年化成本</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {costs.map((c) => (
                    <tr key={c.record.id}>
                      <td>{c.record.date}</td>
                      <td>
                        {c.fromSymbol} → {c.toSymbol}
                      </td>
                      <td className="num">{fmtNum(c.record.quantity)}</td>
                      <td className="num">{fmtNum(c.points)}</td>
                      <td className="num">{fmtMoney(c.spreadCost, c.currency)}</td>
                      <td className="num">{fmtMoney(c.fee + c.tax, c.currency)}</td>
                      <td className="num">{fmtPct(c.annualCost)}</td>
                      <td>
                        <button
                          className="ghost"
                          aria-label={`取消 ${c.record.date} ${c.fromSymbol} 的轉倉標記`}
                          onClick={() => removeRow('rollovers', c.record.id)}
                        >
                          取消標記
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted futures-note">取消標記只是不再當作轉倉，買賣紀錄會保留。</p>
          </Accordion>
        </>
      )}
      {ignored > 0 && (
        <p className="muted futures-note">
          有 {ignored} 組交易標為不是轉倉。{' '}
          <button
            className="ghost"
            onClick={() => upsertRow('settings', { ...settings, ignoredRolls: undefined })}
          >
            重新檢視
          </button>
        </p>
      )}
    </Card>
  );
}
