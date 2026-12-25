import { useState } from 'react';
import { bookIsFresh, getSettings, rollRuleOf, rollTicket, type RollTodo } from '@core/index';
import { Modal } from '../../components/ui';
import { fmtShortTime } from '../../format';
import { useData } from '../../store';

/** A button that shows a roll as text to copy into a broker's order screen. */
export function RollTicket({ todo }: { todo: RollTodo }) {
  const data = useData();
  const [text, setText] = useState<string>();
  const [copied, setCopied] = useState<'done' | 'failed'>();
  const { near, target, position, series, spread, pricedAt } = todo;
  if (!near || !target) return null;

  // Written when opened, so prices that went stale on screen are left out.
  const show = () => {
    const { staleQuoteMinutes } = getSettings(data).alerts;
    setCopied(undefined);
    setText(
      rollTicket({
        series,
        near,
        far: target,
        spread,
        direction: position.contracts > 0 ? 'long' : 'short',
        contracts: Math.abs(position.contracts),
        pricedAt: fmtShortTime(pricedAt),
        fresh: !!pricedAt && bookIsFresh({ at: pricedAt }, Date.now(), staleQuoteMinutes),
        maxAnnualCost: rollRuleOf(data, series.id).maxAnnualCost,
      }),
    );
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text!);
      setCopied('done');
    } catch {
      setCopied('failed');
    }
  };

  return (
    <>
      <button onClick={show}>下單明細</button>
      {text !== undefined && (
        <Modal
          title={`${series.name}下單明細`}
          onClose={() => setText(undefined)}
          footer={
            <button className="primary" onClick={() => void copy()}>
              複製
            </button>
          }
        >
          <pre className="roll-ticket" tabIndex={0} aria-label="下單明細內容">
            {text}
          </pre>
          <p className="muted" role="status">
            {copied === 'done'
              ? '已複製。'
              : copied === 'failed'
                ? '瀏覽器不允許複製，請自行選取上面的文字。'
                : '本網站不會送出委託，請自行到券商下單。成交後再回來記錄。'}
          </p>
        </Modal>
      )}
    </>
  );
}
