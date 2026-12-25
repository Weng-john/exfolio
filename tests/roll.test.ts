import { describe, expect, it } from 'vitest';
import {
  computePortfolio,
  buildNotifications,
  contractInstrument,
  contractMismatch,
  contractOf,
  futuresPositions,
  isTaifexTradingDay,
  listedContracts,
  nextContract,
  rollSeriesOf,
  rollSpread,
  rollTodos,
  spreadLadder,
  taifexTradingDaysUntil,
  timeLeft,
  type AppData,
  type ContractBook,
} from '@core/index';
import { pickContractBooks, pickDailyQuote } from '../server/quotes';
import { fresh, setPrice, tx } from './helpers';

const series = (id: string) => rollSeriesOf(id)!;
const months = (id: string, day: string) => listedContracts(series(id), day).map((c) => c.month);

describe('TAIFEX trading calendar', () => {
  it('knows weekends, holidays and the days before the Lunar New Year', () => {
    expect(isTaifexTradingDay('2026-12-22')).toBe(true);
    expect(isTaifexTradingDay('2026-12-25')).toBe(false);
    expect(isTaifexTradingDay('2026-12-26')).toBe(false);
    expect(isTaifexTradingDay('2027-02-02')).toBe(false);
    expect(isTaifexTradingDay('2027-02-11')).toBe(true);
  });

  it('counts trading days, zero on the last one', () => {
    expect(taifexTradingDaysUntil('2027-01-20', '2027-01-20')).toBe(0);
    expect(taifexTradingDaysUntil('2027-01-19', '2027-01-20')).toBe(1);
    // Across the 2027 Lunar New Year: 2/1, then 2/11, 12, 15, 16, 17.
    expect(taifexTradingDaysUntil('2027-02-01', '2027-02-17')).toBe(5);
    expect(taifexTradingDaysUntil('2027-01-21', '2027-01-20')).toBe(-1);
  });
});

describe('contract months', () => {
  // The green cells of the exchange's own 2026 and 2027 calendars.
  it.each([
    ['2026', '01-21 02-23 03-18 04-15 05-20 06-17 07-15 08-19 09-16 10-21 11-18 12-16'],
    ['2027', '01-20 02-17 03-17 04-21 05-19 06-16 07-21 08-18 09-16 10-20 11-17 12-15'],
  ])('expires on the last trading days the exchange published for %s', (year, days) => {
    const expiries = days
      .split(' ')
      .map((_, i) => contractOf(series('fut_TX'), `${year}-${String(i + 1).padStart(2, '0')}`));
    expect(expiries.map((c) => c.expiry.slice(5)).join(' ')).toBe(days);
    expect(expiries.every((c) => c.expiryCertain)).toBe(true);
  });

  it('marks an expiry uncertain when that year has no calendar yet', () => {
    expect(contractOf(series('fut_TX'), '2028-01')).toMatchObject({
      expiry: '2028-01-19',
      expiryCertain: false,
    });
  });

  // Months the exchange's quote service listed on 2026-12-22.
  it('lists the months that trade', () => {
    expect(months('fut_TX', '2026-12-22')).toEqual([
      '2027-01',
      '2027-02',
      '2027-03',
      '2027-06',
      '2027-09',
      '2027-12',
    ]);
    expect(months('fut_SRF', '2026-12-22')).toEqual([
      '2027-01',
      '2027-02',
      '2027-03',
      '2027-06',
      '2027-09',
    ]);
    expect(contractOf(series('fut_SRF'), '2027-01').quoteSymbol).toBe('SRFA7-F');
  });

  it('keeps a contract listed through its last trading day', () => {
    expect(months('fut_TMF', '2027-01-20')[0]).toBe('2027-01');
    expect(months('fut_TMF', '2027-01-21')[0]).toBe('2027-02');
  });

  it('lists the current and next Binance quarter', () => {
    const symbols = (day: string) =>
      listedContracts(series('dlv_BTCUSDT'), day).map((c) => c.quoteSymbol);
    expect(symbols('2026-12-22')).toEqual(['BTCUSDT_261225', 'BTCUSDT_270326']);
    expect(symbols('2026-12-26')).toEqual(['BTCUSDT_270326', 'BTCUSDT_270625']);
    expect(timeLeft(series('dlv_BTCUSDT'), '2026-12-22', '2026-12-25')).toEqual({
      count: 3,
      unit: '天',
      certain: true,
    });
  });

  it('creates a month with its own expiry and quote, keeping known margins', () => {
    const data = fresh();
    data.instruments.find((i) => i.id === 'fut_TMF')!.initialMargin = 16_000;
    const tmf = series('fut_TMF');
    const created = contractInstrument(tmf, contractOf(tmf, '2027-02'), data.instruments);
    expect(created).toMatchObject({
      id: 'fut_TMF_202702',
      symbol: 'TMF-202702',
      expiry: '2027-02-17',
      quoteSymbol: 'TMFB7-F',
      initialMargin: 16_000,
      multiplier: 10,
    });
    expect(contractMismatch(created)).toBeUndefined();
    expect(contractMismatch({ ...created, expiry: '2027-02-20', quoteSymbol: 'TMF' })).toEqual({
      expiry: '2027-02-17',
      quoteSymbol: 'TMFB7-F',
    });
  });
});

// Closing prices of the micro TAIEX contract on 2026-12-22.
const book = (bid?: number, ask?: number, last?: number): ContractBook => ({
  bid,
  ask,
  last,
  session: 'day',
  at: '2026-12-22T06:00:00.000Z',
});
const jan = { expiry: '2027-01-20', book: book(38_937, 38_947, 38_941) };
const feb = { expiry: '2027-02-17', book: book(39_081, 39_098, 39_084) };

describe('roll spread', () => {
  it('charges a long the near bid and the far ask', () => {
    const spread = rollSpread('long', jan, feb);
    expect(spread).toMatchObject({ cost: 161, lastSpread: 143, days: 28 });
    expect(spread.annualCost).toBeCloseTo((161 / 38_937) * (365 / 28), 10);
  });

  it('pays a short for the same roll, less the spread', () => {
    expect(rollSpread('short', jan, feb).cost).toBe(-(39_081 - 38_947));
  });

  it('gives no cost when a side is missing, saying which', () => {
    const noAsk = { ...feb, book: book(39_081, undefined, 39_084) };
    expect(rollSpread('long', jan, noAsk)).toMatchObject({
      problem: '遠月沒有賣價',
      lastSpread: 143,
    });
    expect(rollSpread('short', jan, noAsk).cost).toBeDefined();
    expect(rollSpread('long', { ...jan, book: book(undefined, 1) }, feb).problem).toBe(
      '近月沒有買價',
    );
    expect(rollSpread('long', { expiry: jan.expiry }, feb).problem).toBe('沒有報價');
  });

  it('never compares a day price with a night price', () => {
    const night = { ...feb, book: { ...feb.book, session: 'night' as const } };
    expect(rollSpread('long', jan, night).cost).toBeUndefined();
  });

  it('measures every later month from the near one', () => {
    const books = new Map([
      ['TMFA7-F', jan.book],
      ['TMFB7-F', feb.book],
    ]);
    const rows = spreadLadder(series('fut_TMF'), '2026-12-22', books);
    expect(rows.map((r) => r.far.month)).toEqual([
      '2027-02',
      '2027-03',
      '2027-06',
      '2027-09',
      '2027-12',
    ]);
    expect(rows[0].spread.cost).toBe(161);
    expect(rows[1].spread.problem).toBe('沒有報價');
  });
});

describe('roll to-dos', () => {
  const NOW = Date.parse('2026-12-22T07:00:00.000Z');
  const books = new Map([
    ['TMFA7-F', jan.book],
    ['TMFB7-F', feb.book],
  ]);

  function holding(quantity: number, month = '2027-01'): AppData {
    const data = fresh();
    const tmf = series('fut_TMF');
    const contract = contractInstrument(tmf, contractOf(tmf, month), data.instruments);
    data.instruments.push(contract);
    data.transactions.push(
      tx({
        type: quantity > 0 ? 'buy' : 'sell',
        date: '2026-12-01',
        accountId: 'kgi_fut',
        instrumentId: contract.id,
        quantity: Math.abs(quantity),
        price: 38_000,
      }),
    );
    setPrice(data, contract.id, 38_900);
    return data;
  }
  const todosOf = (data: AppData, day: string, now = NOW) =>
    rollTodos(data, futuresPositions(data, computePortfolio(data), day), day, books, now);
  const allow = (data: AppData, maxAnnualCost: number) => {
    data.settings[0].alerts.rollRules = { fut_TMF: { maxAnnualCost } };
  };

  it('stays quiet until five trading days before expiry', () => {
    const data = holding(2);
    expect(todosOf(data, '2027-01-12')[0].reason).toBeUndefined();
    expect(todosOf(data, '2027-01-13')[0].reason).toBe('soon');
    expect(todosOf(data, '2027-01-15')[0].reason).toBe('urgent');
    expect(todosOf(data, '2027-01-21')[0].reason).toBe('expired');
  });

  it('names the month to roll into and whether it exists', () => {
    const data = holding(2);
    const [todo] = todosOf(data, '2026-12-22');
    expect(todo.target?.month).toBe('2027-02');
    expect(todo.targetInstrumentId).toBeUndefined();
    const tmf = series('fut_TMF');
    data.instruments.push(contractInstrument(tmf, contractOf(tmf, '2027-02'), data.instruments));
    expect(todosOf(data, '2026-12-22')[0].targetInstrumentId).toBe('fut_TMF_202702');
  });

  it('reminds by price once the yearly cost is within the limit', () => {
    const data = holding(2); // The roll costs 5.4% a year.
    expect(todosOf(data, '2026-12-22')[0].reason).toBeUndefined();
    allow(data, 0.05);
    expect(todosOf(data, '2026-12-22')[0].reason).toBeUndefined();
    allow(data, 0.055);
    expect(todosOf(data, '2026-12-22')[0].reason).toBe('price');
  });

  it('judges a short by what it pays, so a negative limit works', () => {
    const data = holding(-1); // Rolling earns 4.5% a year.
    allow(data, -0.05);
    expect(todosOf(data, '2026-12-22')[0].reason).toBeUndefined();
    allow(data, -0.04);
    expect(todosOf(data, '2026-12-22')[0].reason).toBe('price');
  });

  it('does not act on prices older than the staleness limit', () => {
    const data = holding(2);
    allow(data, 1);
    expect(todosOf(data, '2026-12-22', NOW + 25 * 3_600_000)[0].reason).toBeUndefined();
  });

  it('does not price a weekly contract as the monthly one', () => {
    const data = holding(2);
    data.instruments.at(-1)!.expiry = '2027-01-06';
    const [todo] = todosOf(data, '2026-12-22');
    expect(todo.spread?.cost).toBeUndefined();
    expect(todo.target?.month).toBe('2027-01');
  });

  it('says when a position has no month, without a notification', () => {
    const data = fresh();
    data.transactions.push(
      tx({
        type: 'buy',
        date: '2026-12-01',
        accountId: 'kgi_fut',
        instrumentId: 'fut_TMF',
        quantity: 1,
        price: 38_000,
      }),
    );
    setPrice(data, 'fut_TMF', 38_900);
    expect(todosOf(data, '2026-12-22')[0].reason).toBe('undated');
    const list = buildNotifications(data, computePortfolio(data), '2026-12-22', books);
    expect(list.some((n) => n.category === 'futures-expiry')).toBe(false);
  });

  it('finds the nearest listed month after a skipped one', () => {
    expect(nextContract(series('fut_SRF'), '2027-03-17', '2026-12-22')?.month).toBe('2027-06');
  });
});

describe('pickContractBooks', () => {
  const row = (id: string, last: string, bid: string, ask: string, time: string) => ({
    SymbolID: id,
    CLastPrice: last,
    CBestBidPrice: bid,
    CBestAskPrice: ask,
    CDate: '20261222',
    CTime: time,
  });
  const symbols = ['TXFA7-F', 'TXFC7-F'];
  const now = new Date('2026-12-22T08:42:00.000Z');
  const day = [
    row('TXFA7-F', '38952.00', '38942.00', '38951.00', '134459'),
    row('TXFC7-F', '39023.00', '39203.00', '39220.00', '121933'),
  ];

  it('takes every month from the session the near one last traded in', () => {
    const night = [
      row('TXFA7-M', '38537.00', '38532.00', '38534.00', '164210'),
      row('TXFC7-M', '0.00', '38795.00', '38807.00', ''),
    ];
    const far = pickContractBooks(symbols, [...day, ...night], now).get('TXFC7-F')!;
    expect(far.book).toMatchObject({ bid: 38_795, ask: 38_807, session: 'night' });
    // Not traded tonight: the day's trade is its price, but not part of a spread.
    expect(far.book!.last).toBeUndefined();
    expect(far.price).toBe(39_023);
  });

  it('stays with the day session until the night one trades', () => {
    const blank = [row('', '', '', '', ''), row('TXFA7-M', '', '', '', '')];
    const books = pickContractBooks(symbols, [...day, ...blank], now);
    expect(books.get('TXFA7-F')!.book).toMatchObject({ last: 38_952, session: 'day' });
  });

  it('reads a zero price as no order', () => {
    const books = pickContractBooks(
      ['SRFI7-F'],
      [row('SRFI7-F', '0.00', '92.30', '0.00', '')],
      now,
    );
    expect(books.get('SRFI7-F')).toMatchObject({ book: { bid: 92.3, ask: undefined } });
    expect(books.get('SRFI7-F')!.price).toBeUndefined();
  });
});

describe('pickDailyQuote', () => {
  // Rows as the exchange's open data gave them on 2026-12-25.
  const row = (month: string, session: string, last: string, bid: string, ask: string) => ({
    Date: '20261224',
    Contract: 'SRF',
    'ContractMonth(Week)': month,
    TradingSession: session,
    Last: last,
    BestBid: bid,
    BestAsk: ask,
  });
  const rows = [
    row('202701', '盤後', '89.1', '89', '89.1'),
    row('202701', '一般', '89.75', '89.7', '89.75'),
    row('202701/202702', '一般', '0.3', '0.25', '0.3'),
    row('202709', '一般', '-', '89.85', '-'),
  ];
  const at = '2026-12-24T05:45:00.000Z';

  it('reads the regular close, dated to that close', () => {
    const quote = {
      price: 89.75,
      asOf: at,
      book: { bid: 89.7, ask: 89.75, last: 89.75, session: 'day', at },
    };
    expect(pickDailyQuote('SRFA7-F', rows, '2026-12-25')).toMatchObject(quote);
    // A product code means its nearest month.
    expect(pickDailyQuote('SRF', rows, '2026-12-25')).toMatchObject(quote);
  });

  it('leaves out what the exchange left blank', () => {
    const quote = pickDailyQuote('SRFI7-F', rows, '2026-12-25')!;
    expect(quote.price).toBeUndefined();
    expect(quote.book).toMatchObject({ bid: 89.85, ask: undefined, last: undefined });
    expect(pickDailyQuote('SRFB7-F', rows, '2026-12-25')).toBeUndefined();
    expect(pickDailyQuote('XYZ', rows, '2026-12-25')).toBeUndefined();
  });
});
