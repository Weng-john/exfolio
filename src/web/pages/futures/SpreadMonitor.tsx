import { Fragment, useMemo, useState } from 'react';
import {
  bookIsFresh,
  getSettings,
  ROLL_SERIES,
  rollSeriesOf,
  spreadLadder,
  timeLeft,
  type AppData,
  type ContractBook,
  type FuturesPosition,
} from '@core/index';
import { Accordion, Toggle } from '../../components/Primitives';
import { Badge, Card } from '../../components/ui';
import type { ContractQuotes } from '../../contractQuotes';
import { fmtMoney, fmtNum, fmtPct, fmtShortTime } from '../../format';
import { RollRules } from './RollRules';

const SESSION: Record<ContractBook['session'], string> = {
  day: '日盤',
  night: '夜盤',
  continuous: '即時',
};

function Book({ month, book }: { month: string; book?: ContractBook }) {
  return (
    <>
      {month}
      <span className="muted futures-sub">
        {book ? `買 ${fmtNum(book.bid)}／賣 ${fmtNum(book.ask)}` : '沒有報價'}
      </span>
    </>
  );
}

interface Props {
  data: AppData;
  positions: FuturesPosition[];
  quotes: ContractQuotes;
  day: string;
}

const SOURCE_NOTE: Record<ContractQuotes['taifex'], string> = {
  live: '期交所買賣價由後端每分鐘讀取一次，仍可能延遲，下單前請以券商報價為準。',
  snapshot:
    '期交所買賣價來自定時快照，可能是前一個交易日收盤時的價格，請看報價時間；適合看趨勢，不適合抓盤中時機。',
  failed: '現在讀不到期交所的即時買賣價，顯示的是最後一次取得的價格，請看報價時間。',
};

/** What rolling to a later month costs now, for every series that rolls. */
export function SpreadMonitor({ data, positions, quotes, day }: Props) {
  const [allMonths, setAllMonths] = useState(false);
  const staleMinutes = getSettings(data).alerts.staleQuoteMinutes;

  const groups = useMemo(() => {
    const rows = ROLL_SERIES.map((series) => {
      // Positions come nearest expiry first: the one that rolls next decides.
      const held = positions.find(
        (p) => p.type === 'future' && rollSeriesOf(p.seriesId)?.id === series.id,
      );
      const direction = held && held.contracts < 0 ? ('short' as const) : ('long' as const);
      const ladder = spreadLadder(series, day, quotes.books, {
        direction,
        nearMonth: held?.expiry?.slice(0, 7),
      });
      return { series, held: !!held, direction, ladder };
    });
    return [...rows.filter((r) => r.held), ...rows.filter((r) => !r.held)];
  }, [positions, quotes.books, day]);

  const outdated = groups.some(({ ladder }) => {
    const book = ladder[0]?.nearBook;
    return book && !bookIsFresh(book, Date.now(), staleMinutes);
  });

  return (
    <Card
      title="近遠月價差"
      actions={<Toggle label="顯示所有月份" checked={allMonths} onChange={setAllMonths} />}
    >
      <p className="muted futures-intro">
        現在轉倉的成本：多單賣在近月買價、買在遠月賣價，空單相反。負數代表轉倉可收錢。
      </p>
      {outdated && (
        <div className="notice">部分買賣價已超過你設定的過期時間，不會用來觸發價差提醒。</div>
      )}
      <div className="table-wrap" role="region" aria-label="近遠月價差（可左右捲動）" tabIndex={0}>
        <table className="futures-table stack-table">
          <thead>
            <tr>
              <th>商品</th>
              <th>近月</th>
              <th>遠月</th>
              <th className="num">轉倉成本</th>
              <th className="num">年化成本</th>
              <th className="num">每口金額</th>
              <th className="num">成交價差</th>
              <th>報價時間</th>
            </tr>
          </thead>
          <tbody>
            {groups.map(({ series, held, direction, ladder }) => (
              <Fragment key={series.id}>
                {(allMonths ? ladder : ladder.slice(0, 1)).map(
                  ({ near, far, nearBook, farBook, spread }) => {
                    const left = timeLeft(series, day, near.expiry);
                    return (
                      <tr key={far.month}>
                        <td>
                          {series.name} {held && <Badge tone="info">持有</Badge>}
                          <span className="muted futures-sub">
                            {direction === 'long' ? '以多單計' : '以空單計'} · 近月剩 {left.count}{' '}
                            {left.unit}
                          </span>
                        </td>
                        <td>
                          <Book month={near.month} book={nearBook} />
                        </td>
                        <td>
                          <Book month={far.month} book={farBook} />
                        </td>
                        <td className="num">
                          {spread.cost === undefined ? (
                            <span className="muted">{spread.problem}</span>
                          ) : (
                            `${fmtNum(spread.cost)} 點`
                          )}
                        </td>
                        <td className="num">{fmtPct(spread.annualCost)}</td>
                        <td className="num">
                          {spread.cost === undefined
                            ? '—'
                            : fmtMoney(
                                spread.cost * series.template.multiplier,
                                series.template.currency,
                              )}
                        </td>
                        <td className="num">{fmtNum(spread.lastSpread)}</td>
                        <td>
                          {nearBook
                            ? `${fmtShortTime(nearBook.at)} ${SESSION[nearBook.session]}`
                            : '—'}
                        </td>
                      </tr>
                    );
                  },
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted futures-note">
        {SOURCE_NOTE[quotes.taifex]}未含手續費與期交稅；成交價差的兩筆成交可能不在同一時間。年化成本
        = 轉倉成本 ÷ 近月價格 × 365 ÷ 兩個到期日相差天數，台股期貨另外會受除息影響。
      </p>
      <Accordion title="轉倉提醒條件">
        <RollRules data={data} />
      </Accordion>
    </Card>
  );
}
