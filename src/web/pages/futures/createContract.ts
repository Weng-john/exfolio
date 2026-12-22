import {
  contractInstrument,
  instrumentOfMonth,
  rollSeriesOf,
  SEED_INDICES,
  type ContractMonth,
} from '@core/index';
import { refreshQuotes } from '../../quotes';
import { getState, upsertRow } from '../../store';

/** Creates the instrument for a contract month unless it exists; returns its id. */
export function createContract(contract: ContractMonth): string {
  const { data } = getState();
  const existing = instrumentOfMonth(data.instruments, contract);
  if (existing) return existing.id;
  const series = rollSeriesOf(contract.seriesId)!;
  const instrument = contractInstrument(series, contract, data.instruments);
  if (!data.indices.some((i) => i.id === instrument.indexId)) {
    const index = SEED_INDICES.find((i) => i.id === instrument.indexId);
    if (index) upsertRow('indices', index);
  }
  upsertRow('instruments', instrument);
  void refreshQuotes();
  return instrument.id;
}
