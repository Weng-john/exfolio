import { describe, expect, it } from 'vitest';
import {
  buildStatementTransactions,
  computePortfolio,
  contractInstrument,
  contractOf,
  detectStatementTable,
  findRollMatches,
  futuresPositions,
  matchToRollover,
  maxRollCost,
  parseStatementRows,
  readContract,
  rollCosts,
  rollCostsByYear,
  rollSeriesOf,
  rollSpread,
  rollTicket,
  rollTodos,
  statementTxId,
  suggestMapping,
  type AppData,
  type StatementOptions,
  type Transaction,
} from '@core/index';
import { fresh, tx } from './helpers';

const series = (id: string) => rollSeriesOf(id)!;

/** Seed data plus dated contracts, named like `fut_TMF_202701`. */
function withContracts(...ids: string[]): AppData {
  const data = fresh();
  for (const id of ids) {
    const [, product, code] = id.split('_');
    const s = series(`fut_${product}`);
    const month = `${code.slice(0, 4)}-${code.slice(4)}`;
    data.instruments.push(contractInstrument(s, contractOf(s, month), data.instruments));
  }
  return data;
}

describe('reading the contract of a statement line', () => {
  const read = (symbol: string, name?: string, contractMonth?: string) =>
    readContract({ symbol, name, contractMonth, date: '2027-01-14' }, true);

  it.each([
    ['TMF202702', undefined, undefined, 'fut_TMF', '2027-02'],
    ['TMF-202702', undefined, undefined, 'fut_TMF', '2027-02'],
    ['TMFB7', undefined, undefined, 'fut_TMF', '2027-02'],
    ['MXFC7', undefined, undefined, 'fut_MTX', '2027-03'],
    ['FITX', undefined, '202702', 'fut_TX', '2027-02'],
    ['FIMTX', undefined, '2027/02', 'fut_MTX', '2027-02'],
    ['TMF', '微型臺指期貨202702', undefined, 'fut_TMF', '2027-02'],
    ['TMF', undefined, '02', 'fut_TMF', '2027-02'],
    ['TMF', undefined, '116/02', 'fut_TMF', '2027-02'],
    ['', '微型台指 2027/02', undefined, 'fut_TMF', '2027-02'],
    ['', '小台指 02月', undefined, 'fut_MTX', '2027-02'],
    ['', '小型元大台灣50ETF期貨 202702', undefined, 'fut_SRF', '2027-02'],
    ['', '台指期 2027年2月', undefined, 'fut_TX', '2027-02'],
    ['TMF', undefined, '2027/02/17', 'fut_TMF', '2027-02'],
    ['BTCUSDT_270326', undefined, undefined, 'dlv_BTCUSDT', '2027-03'],
  ])('%s / %s / %s', (symbol, name, cell, seriesId, month) => {
    const found = read(symbol, name, cell);
    expect([found?.series.id, found?.month]).toEqual([seriesId, month]);
  });

  it.each([
    ['TMF', undefined, undefined, '看不出合約月份'],
    ['TMFB7', undefined, '202703', '各欄寫的合約月份不一致'],
    ['TMF', undefined, '202612', '成交日晚於該月份的到期日'],
    ['TMF', undefined, '2027/02/10', '寫的到期日不是該月份的最後交易日'],
    ['TX', '臺指期週契約', '202702W1', '看起來是週契約'],
  ])('leaves %s / %s / %s to the user', (symbol, name, cell, problem) => {
    expect(read(symbol, name, cell)).toMatchObject({ problem });
    expect(read(symbol, name, cell)?.month).toBeUndefined();
  });

  it('does not take options, other products or stocks for these futures', () => {
    expect(read('TXO', '臺指選擇權 202702')).toBeUndefined();
    expect(read('TXO22000B7')).toBeUndefined();
    expect(read('2330', '台積電')).toBeUndefined();
    expect(readContract({ symbol: 'TX', date: '2027-01-14' }, false)).toBeUndefined();
  });
});

describe('importing futures by contract month', () => {
  const HEAD = '成交日期\t商品代碼\t商品名稱\t契約月份\t買賣別\t口數\t成交價\t手續費\n';
  const run = (text: string, data: AppData, extra: Partial<StatementOptions> = {}) => {
    const table = detectStatementTable(HEAD + text);
    const { mapping } = suggestMapping(table.headers);
    expect(mapping.contractMonth).toBe('契約月份');
    const options: StatementOptions = {
      accountId: 'kgi_fut',
      bucket: 'core',
      dateOrder: 'ymd',
      roc: 'auto',
      quantityUnit: 'share',
      estimateMissingFees: false,
      ...extra,
    };
    return buildStatementTransactions(
      parseStatementRows(table, mapping, options),
      mapping,
      options,
      data,
    );
  };
  const roll =
    '2027/01/14\tTMF\t微型臺指\t202701\t賣出\t1\t38937\t20\n' +
    '2027/01/14\tTMF\t微型臺指\t202702\t買進\t1\t39098\t20\n';

  it('books the two sides of a roll to their own months', () => {
    const result = run(roll, withContracts('fut_TMF_202701', 'fut_TMF_202702'));
    expect(result.transactions.map((t) => t.instrumentId)).toEqual([
      'fut_TMF_202701',
      'fut_TMF_202702',
    ]);
  });

  it('proposes a month that has no instrument, and waits for the go-ahead', () => {
    const data = withContracts('fut_TMF_202701');
    const asked = run(roll, data);
    expect(asked.transactions).toHaveLength(1);
    expect(asked.newInstruments).toHaveLength(1);
    const [proposal] = asked.newInstruments;
    expect(proposal).toMatchObject({
      confirmed: false,
      instrument: { expiry: '2027-02-17', quoteSymbol: 'TMFB7-F', multiplier: 10 },
    });
    const done = run(roll, data, {
      confirmedInstruments: { [proposal.key]: proposal.instrument },
    });
    expect(done.transactions).toHaveLength(2);
    expect(done.newInstruments[0].confirmed).toBe(true);
  });

  it('asks row by row when the month is missing, so a roll can be told apart', () => {
    const text =
      '2027/01/14\tTMF\t微型臺指\t\t賣出\t1\t38937\t20\n' +
      '2027/01/14\tTMF\t微型臺指\t\t買進\t1\t39098\t20\n';
    const data = withContracts('fut_TMF_202701');
    const asked = run(text, data);
    expect(asked.transactions).toEqual([]);
    expect(asked.contractQuestions).toHaveLength(2);
    const [near, far] = asked.contractQuestions;
    const month = far.options.find((o) => o.label.startsWith('2027-02'))!;
    const done = run(text, data, {
      instrumentChoices: { [near.key]: 'fut_TMF_202701', [far.key]: month.value },
    });
    expect(done.transactions.map((t) => t.instrumentId)).toEqual([
      'fut_TMF_202701',
      'fut_TMF_202702',
    ]);
    // The month picked has to be created along with the trades.
    expect(done.newInstruments).toMatchObject([
      { confirmed: true, instrument: { id: 'fut_TMF_202702' } },
    ]);
  });

  it('asks even when the product code is the symbol of a dated contract', () => {
    const data = fresh();
    data.instruments = data.instruments.map((i) =>
      i.id === 'fut_TMF' ? { ...i, expiry: '2027-01-20' } : i,
    );
    const result = run('2027/01/14\tTMF\t微型臺指\t\t買進\t1\t39098\t20\n', data);
    expect(result.transactions).toEqual([]);
    expect(result.contractQuestions[0].options[0]).toEqual({
      value: 'fut_TMF',
      label: '2027-01（TMF）',
    });
  });

  it('knows a trade that was imported before months were read', () => {
    const data = withContracts('fut_TMF_202701', 'fut_TMF_202702');
    const old = ['kgi_fut', '2027-01-14', 'fut_TMF', 'sell', '1', '38937', undefined];
    data.transactions.push(
      tx({
        id: statementTxId(old, 1),
        date: '2027-01-14',
        type: 'sell',
        accountId: 'kgi_fut',
        instrumentId: 'fut_TMF',
        quantity: 1,
        price: 38937,
      }),
    );
    const result = run(roll, data);
    expect(result.duplicates).toBe(1);
    expect(result.transactions).toHaveLength(1);
    expect(result.warnings.join()).toContain('沒有月份');
  });
});

describe('finding rolls among trades', () => {
  const trade = (
    id: string,
    date: string,
    type: 'buy' | 'sell',
    month: string,
    quantity: number,
    price: number,
    extra: Partial<Transaction> = {},
  ) =>
    tx({
      id,
      date,
      type,
      accountId: 'kgi_fut',
      instrumentId: `fut_TMF_${month}`,
      quantity,
      price,
      fee: 20 * quantity,
      tax: 8 * quantity,
      ...extra,
    });
  const book = (...trades: Transaction[]) => {
    const data = withContracts('fut_TMF_202701', 'fut_TMF_202702', 'fut_TMF_202703');
    data.transactions.push(...trades);
    return data;
  };

  it('pairs a long roll, and the same for a short', () => {
    const long = findRollMatches(
      book(
        trade('a', '2027-01-04', 'buy', '202701', 2, 38000),
        trade('b', '2027-01-14', 'sell', '202701', 2, 38937),
        trade('c', '2027-01-14', 'buy', '202702', 2, 39098),
      ),
    );
    expect(long).toHaveLength(1);
    expect(long[0]).toMatchObject({ quantity: 2, issues: [], from: { price: 38937, fee: 40 } });
    const short = findRollMatches(
      book(
        trade('a', '2027-01-04', 'sell', '202701', 1, 38000),
        trade('b', '2027-01-14', 'buy', '202701', 1, 38947),
        trade('c', '2027-01-14', 'sell', '202702', 1, 39081),
      ),
    );
    expect(short).toMatchObject([{ quantity: -1, issues: [] }]);
  });

  it('does not take a new spread, a move to an earlier month or a plain close for a roll', () => {
    expect(
      findRollMatches(
        book(
          trade('a', '2027-01-14', 'sell', '202701', 1, 38937),
          trade('b', '2027-01-14', 'buy', '202702', 1, 39098),
        ),
      ),
    ).toEqual([]);
    expect(
      findRollMatches(
        book(
          trade('a', '2027-01-04', 'buy', '202702', 1, 38000),
          trade('b', '2027-01-14', 'sell', '202702', 1, 39081),
          trade('c', '2027-01-14', 'buy', '202701', 1, 38947),
        ),
      ),
    ).toEqual([]);
  });

  it('flags different sizes and more than one possible month', () => {
    const matches = findRollMatches(
      book(
        trade('a', '2027-01-04', 'buy', '202701', 3, 38000),
        trade('b', '2027-01-14', 'sell', '202701', 3, 38937),
        trade('c', '2027-01-14', 'buy', '202702', 1, 39098),
        trade('d', '2027-01-14', 'buy', '202703', 2, 39300),
      ),
    );
    expect(matches.map((m) => m.quantity).sort()).toEqual([1, 2]);
    for (const m of matches) {
      expect(m.issues.join()).toContain('口數不同');
      expect(m.issues.join()).toContain('多個月份');
    }
  });

  it('offers what is left after one part of a split roll is confirmed', () => {
    const data = book(
      trade('a', '2027-01-04', 'buy', '202701', 3, 38000),
      trade('b', '2027-01-14', 'sell', '202701', 3, 38937),
      trade('c', '2027-01-14', 'buy', '202702', 1, 39098),
      trade('d', '2027-01-14', 'buy', '202703', 2, 39300),
    );
    const first = findRollMatches(data).find((m) => m.quantity === 1)!;
    data.rollovers.push(matchToRollover(first));
    const rest = findRollMatches(data);
    expect(rest).toMatchObject([{ quantity: 2, from: { quantity: 2, fee: 40, tax: 16 } }]);
    expect(rest[0].issues.join()).not.toContain('口數不同');
    data.rollovers.push(matchToRollover(rest[0]));
    expect(findRollMatches(data)).toEqual([]);
    // Fees of the split close are shared out, not counted twice.
    expect(rollCosts(data).reduce((s, c) => s + c.fee, 0)).toBeCloseTo(120);
    expect(new Set(data.rollovers.map((r) => r.id)).size).toBe(2);
  });

  it('keeps out what the user said is not a roll', () => {
    const data = book(
      trade('a', '2027-01-04', 'buy', '202701', 1, 38000),
      trade('b', '2027-01-14', 'sell', '202701', 1, 38937),
      trade('c', '2027-01-14', 'buy', '202702', 1, 39098),
    );
    const [match] = findRollMatches(data);
    data.settings[0] = { ...data.settings[0], ignoredRolls: [match.key] };
    expect(findRollMatches(data)).toEqual([]);
  });

  it('adds rolls up by year and product, spread apart from fees and tax', () => {
    const data = book(
      trade('a', '2026-12-04', 'buy', '202701', 1, 38000),
      trade('b', '2027-01-14', 'sell', '202701', 1, 38937),
      trade('c', '2027-01-14', 'buy', '202702', 1, 39098),
      trade('d', '2027-02-10', 'sell', '202702', 1, 39500),
      trade('e', '2027-02-10', 'buy', '202703', 1, 39400),
    );
    data.rollovers.push(...findRollMatches(data).map(matchToRollover));
    expect(data.rollovers).toHaveLength(2);
    expect(rollCostsByYear(data)).toMatchObject([
      {
        year: '2027',
        unconverted: 0,
        rows: [
          {
            seriesName: '微型臺指期貨',
            rolls: 2,
            contracts: 2,
            spreadCost: 161 * 10 - 100 * 10,
            fee: 80,
            tax: 32,
          },
        ],
        total: { total: 610 + 112 },
      },
    ]);
  });
});

describe('order details to copy', () => {
  const tmf = series('fut_TMF');
  const near = contractOf(tmf, '2027-01');
  const far = contractOf(tmf, '2027-02');
  const at = '2027-01-14T02:00:00.000Z';
  const books = {
    near: { bid: 38937, ask: 38947, last: 38941, session: 'day' as const, at },
    far: { bid: 39081, ask: 39098, last: 39084, session: 'day' as const, at },
  };
  const ticket = (direction: 'long' | 'short', extra: Partial<Parameters<typeof rollTicket>[0]>) =>
    rollTicket({
      series: tmf,
      direction,
      contracts: 2,
      near,
      far,
      spread: rollSpread(
        direction,
        { expiry: near.expiry, book: books.near },
        { expiry: far.expiry, book: books.far },
      ),
      pricedAt: '01/14 10:00',
      fresh: true,
      ...extra,
    });

  it('turns a yearly rate into points, never looser than the rate', () => {
    // 38,937 x 6% x 28 / 365 = 179.2
    expect(maxRollCost(tmf, 38937, 28, 0.06)).toBe(179);
    expect(maxRollCost(series('fut_SRF'), 95.3, 28, 0.06)).toBe(0.4);
    // A rate below zero asks for a credit: -179.2 becomes -180.
    expect(maxRollCost(tmf, 38937, 28, -0.06)).toBe(-180);
  });

  it('says what to sell and buy for a long, with the limit', () => {
    const text = ticket('long', { maxAnnualCost: 0.06 });
    expect(text).toContain('1. 賣出 2 口 2027-01（TMFA7）平倉，參考買價 38,937');
    expect(text).toContain('2. 買進 2 口 2027-02（TMFB7）開倉，參考賣價 39,098');
    expect(text).toContain('遠月減近月最多 179 點（年化成本 6% 以內），目前符合');
    expect(ticket('long', { maxAnnualCost: 0.03 })).toContain('目前不符合');
  });

  it('reverses sides and limit for a short', () => {
    const text = ticket('short', { maxAnnualCost: 0 });
    expect(text).toContain('1. 買進 2 口 2027-01（TMFA7）平倉，參考賣價 38,947');
    expect(text).toContain('遠月減近月至少 0 點');
    expect(text).toContain('目前符合');
  });

  it('gives no limit without a threshold and no prices when they are stale', () => {
    expect(ticket('long', {})).toContain('尚未設定年化成本門檻');
    const stale = ticket('long', { fresh: false, maxAnnualCost: 0.06 });
    expect(stale).toContain('報價已過期');
    expect(stale).not.toMatch(/38,937|39,098|179/);
  });

  it('dates the to-do by the older of its two prices', () => {
    const data = withContracts('fut_TMF_202701');
    data.transactions.push(
      tx({
        type: 'buy',
        date: '2027-01-04',
        accountId: 'kgi_fut',
        instrumentId: 'fut_TMF_202701',
        quantity: 1,
        price: 38000,
      }),
    );
    const older = '2027-01-14T01:00:00.000Z';
    const positions = futuresPositions(data, computePortfolio(data), '2027-01-14');
    const [todo] = rollTodos(
      data,
      positions,
      '2027-01-14',
      new Map([
        ['TMFA7-F', books.near],
        ['TMFB7-F', { ...books.far, at: older }],
      ]),
    );
    expect(todo).toMatchObject({ near: { month: '2027-01' }, pricedAt: older });
  });
});
