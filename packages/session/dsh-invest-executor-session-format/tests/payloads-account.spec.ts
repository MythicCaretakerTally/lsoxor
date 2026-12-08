import { expect, test } from 'vitest';
import { SessionFormatError } from '../src/errors.ts';
import { EXECUTOR_EVENT_TYPES, groupOf } from '../src/events.ts';
import { ACCOUNT_PAYLOAD_TYPES, assertAccountPayload } from '../src/payloads-account.ts';

const ok = (type: string, data: unknown): void => {
  expect(() => { assertAccountPayload(type, data); }).not.toThrow();
};

const bad = (type: string, data: unknown, detail: string): void => {
  expect(() => { assertAccountPayload(type, data); }).toThrow(detail);
};

const caught = (run: () => void): unknown => {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
};

const ORDER_STATUSES = [
  'intent', 'ack', 'partial', 'filled', 'canceled', 'rejected', 'unknown', 'adopted',
] as const;

const order = {
  clientOrderId: 'co_84f1',
  status: 'ack',
  executorId: 'live:binance:spot',
  accountId: 'acc-live-02',
  mode: 'live',
  orderId: 'ord_9e2',
  venueOrderId: '842-ext-1',
  qty: 0.05,
  price: 68_420,
  kind: 'standard',
  instrument: { venue: 'binance', ticker: 'BTCUSDT' },
  side: 'buy',
  orderType: 'limit',
  reduceOnly: false,
  leverage: 3,
  filledQty: 0,
  source: 'session',
};

const fill = {
  fillId: 'fl_31',
  orderId: 'co_84f1',
  qty: 0.05,
  price: 68_420,
  source: 'session',
  executorId: 'live:binance:spot',
  accountId: 'acc-live-02',
  mode: 'live',
  instrument: { venue: 'binance', ticker: 'BTCUSDT' },
  fee: 0.12,
};

const drift = {
  driftId: 'dr_7',
  class: 'missing-order',
  policyId: 'reconcile',
  decision: 'adopt',
  field: 'qty',
  local: '0.08',
  venue: '0.05',
  instrument: { venue: 'binance', ticker: 'BTCUSDT' },
  severity: 'high',
};

test('order status must equal the type suffix', () => {
  for (const status of ORDER_STATUSES) {
    ok(`order/${status}`, { clientOrderId: 'co_84f1', status });
  }
  ok('order/ack', order);
  ok('order/adopted', { ...order, status: 'adopted', source: 'reconciled' });

  bad('order/ack', { status: 'ack' }, 'clientOrderId');
  bad('order/ack', { clientOrderId: 'co_84f1' }, 'status');
  bad('order/ack', { clientOrderId: 'co_84f1', status: 'filled' }, 'status');
  bad('order/filled', { clientOrderId: 'co_84f1', status: 'partial' }, 'status');
  bad('order/adopted', { clientOrderId: 'co_84f1', status: 'unknown' }, 'status');
  bad('order/intent', { clientOrderId: 'co_84f1', status: 'submitted' }, 'status');
  bad('order/intent', { clientOrderId: 'co_84f1', status: 'intent ' }, 'status');
  bad('order/intent', { clientOrderId: 'co_84f1', status: 1 }, 'status');
  bad('order/intent', { clientOrderId: '', status: 'intent' }, 'clientOrderId');
  bad('order/intent', { clientOrderId: 7, status: 'intent' }, 'clientOrderId');
});

test('order core fields are typed; the order entity itself stays executor-owned', () => {
  for (const mode of ['paper', 'live', 'testnet', 'backtest']) {
    ok('order/intent', { clientOrderId: 'c', status: 'intent', mode });
  }
  for (const source of ['session', 'external', 'reconciled']) {
    ok('order/intent', { clientOrderId: 'c', status: 'intent', source });
  }
  ok('order/intent', {
    clientOrderId: 'c', status: 'intent',
    executorId: 'live:binance:perp', accountId: 'acc-1', instrument: { venue: 'binance', ticker: 'BTCUSDT' },
  });

  bad('order/intent', { clientOrderId: 'c', status: 'intent', executorId: '' }, 'executorId');
  bad('order/intent', { clientOrderId: 'c', status: 'intent', accountId: 7 }, 'accountId');
  bad('order/intent', { clientOrderId: 'c', status: 'intent', mode: 'sim' }, 'mode');
  bad('order/intent', { clientOrderId: 'c', status: 'intent', instrument: 7 }, 'instrument');
  bad('order/intent', { clientOrderId: 'c', status: 'intent', instrument: 'BTCUSDT' }, 'instrument');
  bad('order/intent', { clientOrderId: 'c', status: 'intent', instrument: { venue: 'binance' } }, 'instrument.ticker');
  bad('order/intent', { clientOrderId: 'c', status: 'intent', instrument: { venue: 'binance', ticker: 'BTCUSDT', extra: 1 } }, 'instrument.extra');
  bad('order/intent', { clientOrderId: 'c', status: 'intent', source: 'manual' }, 'source');

  // 现货/合约与各所字段不同：执行器自定义的键原样透传，不做语义校验。
  ok('order/intent', {
    clientOrderId: 'c', status: 'intent',
    orderType: 'stop', side: 'long', direction: 'buy', qty: -1,
    timeInForce: 'GTX', positionSide: 'LONG', triggerPrice: 68000,
    venue: { exchange: 'binance', status: 'NEW', rawQty: '1' },
  });
});

test('fill keeps identity/accounting core; fee and venue fields are executor-owned', () => {
  ok('fill/fill', { fillId: 'fl_31', orderId: 'co_84f1', qty: 0.05, price: 68_420, source: 'external' });
  ok('fill/fill', fill);
  ok('fill/fill', { ...fill, notional: 200 });
  for (const notional of [0, -1, '200', NaN, Infinity]) {
    bad('fill/fill', { ...fill, notional }, 'notional');
  }
  ok('fill/fill', { ...fill, source: 'reconciled', fee: 0 });
  // 返佣可以是负数；成交实体里还有资金费、合约张数这类执行器字段。
  ok('fill/fill', {
    fillId: 'f', orderId: 'o', qty: 1, price: 1, source: 'session',
    fee: -0.01, funding: 0.02, contractSize: 100, venue: { tradeId: 'x' },
  });

  bad('fill/fill', {}, 'fillId');
  bad('fill/fill', { fillId: 'f', orderId: 'o', qty: 1, price: 1 }, 'source');
  bad('fill/fill', { orderId: 'o', qty: 1, price: 1, source: 'session' }, 'fillId');
  bad('fill/fill', { fillId: 'f', qty: 1, price: 1, source: 'session' }, 'orderId');
  bad('fill/fill', { fillId: 'f', orderId: 'o', price: 1, source: 'session' }, 'qty');
  bad('fill/fill', { fillId: 'f', orderId: 'o', qty: 1, source: 'session' }, 'price');
  bad('fill/fill', { fillId: '', orderId: 'o', qty: 1, price: 1, source: 'session' }, 'fillId');
  bad('fill/fill', { fillId: 'f', orderId: 'o', qty: 0, price: 1, source: 'session' }, 'qty');
  bad('fill/fill', { fillId: 'f', orderId: 'o', qty: 1, price: 0, source: 'session' }, 'price');
  bad('fill/fill', { fillId: 'f', orderId: 'o', qty: 1, price: 1, source: 'session', mode: 'sim' }, 'mode');
  bad('fill/fill', { fillId: 'f', orderId: 'o', qty: 1, price: 1, source: 'session', instrument: 'BTCUSDT' }, 'instrument');
  bad('fill/fill', {
    fillId: 'f', orderId: 'o', qty: 1, price: 1, source: 'session', executorId: 7,
  }, 'executorId');
  bad('fill/fill', {
    fillId: 'f', orderId: 'o', qty: 1, price: 1, source: 'session', accountId: '',
  }, 'accountId');
  bad('fill/fill', { fillId: 'f', orderId: 'o', qty: 1, price: 1, source: 'venue' }, 'source');
});

test('book snapshot requires the venue source and opaque book payloads', () => {
  ok('book/snapshot', { executorId: 'live:binance:spot', accountId: 'acc-live-02', source: 'venue' });
  ok('book/snapshot', {
    executorId: 'live:binance:spot',
    accountId: 'acc-live-02',
    source: 'venue',
    positions: [{ instrument: { venue: 'binance', ticker: 'BTCUSDT' }, qty: 0.05 }],
    balances: { USDT: '1200', BTC: '0.05' },
    at: 1_762_596_180_000,
  });

  bad('book/snapshot', {}, 'executorId');
  bad('book/snapshot', { accountId: 'acc-live-02', source: 'venue' }, 'executorId');
  bad('book/snapshot', { executorId: 'e', source: 'venue' }, 'accountId');
  bad('book/snapshot', { executorId: 'e', accountId: 'a' }, 'source');
  bad('book/snapshot', { executorId: 'e', accountId: 'a', source: 'local' }, 'source');
  bad('book/snapshot', { executorId: '', accountId: 'a', source: 'venue' }, 'executorId');
  bad('book/snapshot', { executorId: 'e', accountId: 7, source: 'venue' }, 'accountId');
  bad('book/snapshot', {
    executorId: 'e', accountId: 'a', source: 'venue', positions: [Number.NaN],
  }, 'positions');
  bad('book/snapshot', {
    executorId: 'e', accountId: 'a', source: 'venue', balances: Number.NaN,
  }, 'balances');
  bad('book/snapshot', { executorId: 'e', accountId: 'a', source: 'venue', at: -1 }, 'at');
  bad('book/snapshot', { executorId: 'e', accountId: 'a', source: 'venue', at: 1.5 }, 'at');
  bad('book/snapshot', {
    executorId: 'e', accountId: 'a', source: 'venue', orders: [],
  }, 'orders');
});

test('reconcile started types round/cause/scope', () => {
  ok('reconcile/started', { reconcileId: 'rec_1' });
  ok('reconcile/started', {
    reconcileId: 'rec_1', round: 2, cause: 'periodic', scope: 'account',
    executorId: 'live:binance:spot', accountId: 'acc-live-02',
  });
  for (const cause of ['periodic', 'reconnect', 'restore', 'manual', 'unknown']) {
    ok('reconcile/started', { reconcileId: 'rec_1', cause });
  }

  bad('reconcile/started', {}, 'reconcileId');
  bad('reconcile/started', { reconcileId: '' }, 'reconcileId');
  bad('reconcile/started', { reconcileId: 'rec_1', round: -1 }, 'round');
  bad('reconcile/started', { reconcileId: 'rec_1', round: 1.5 }, 'round');
  bad('reconcile/started', { reconcileId: 'rec_1', cause: 'scheduled' }, 'cause');
  bad('reconcile/started', { reconcileId: 'rec_1', scope: 7 }, 'scope');
  bad('reconcile/started', { reconcileId: 'rec_1', executorId: 7 }, 'executorId');
  bad('reconcile/started', { reconcileId: 'rec_1', accountId: '' }, 'accountId');
});

test('reconcile started accepts restore and manual causes', () => {
  ok('reconcile/started', { reconcileId: 'rec_1', cause: 'restore' });
  ok('reconcile/started', { reconcileId: 'rec_1', cause: 'manual' });
});

test('reconcile snapshot pins the venue source', () => {
  ok('reconcile/snapshot', { executorId: 'e', accountId: 'a', source: 'venue' });
  ok('reconcile/snapshot', {
    executorId: 'e',
    accountId: 'a',
    source: 'venue',
    orders: [{ venueOrderId: '842-ext-1', status: 'filled' }],
    positions: [{ instrument: { venue: 'binance', ticker: 'BTCUSDT' }, qty: 0.05 }],
    balances: { USDT: '1200' },
  });

  bad('reconcile/snapshot', {}, 'executorId');
  bad('reconcile/snapshot', { executorId: 'e', accountId: 'a' }, 'source');
  bad('reconcile/snapshot', { executorId: 'e', accountId: 'a', source: 'session' }, 'source');
  bad('reconcile/snapshot', {
    executorId: 'e', accountId: 'a', source: 'venue', orders: [{ qty: Number.NaN }],
  }, 'orders');
  bad('reconcile/snapshot', {
    executorId: 'e', accountId: 'a', source: 'venue', positions: Number.NaN,
  }, 'positions');
  bad('reconcile/snapshot', {
    executorId: 'e', accountId: 'a', source: 'venue', balances: Number.POSITIVE_INFINITY,
  }, 'balances');
  bad('reconcile/snapshot', {
    executorId: 'e', accountId: 'a', source: 'venue', at: 1,
  }, 'at');
});

test('drift decision is adopt|ignore|halt|escalate', () => {
  expect(() => assertAccountPayload('reconcile/drift', { driftId: 'd', class: 'c', policyId: 'p', decision: 'adopt' })).not.toThrow();
  expect(() => assertAccountPayload('reconcile/drift', { driftId: 'd', class: 'c', policyId: 'p', decision: 'disposition' })).toThrow('decision');
  // 契约把 class 列为必填：brief 的示例漏了它，这里钉住必填语义。
  expect(() => assertAccountPayload('reconcile/drift', { driftId: 'd', policyId: 'p', decision: 'adopt' })).toThrow('class');

  for (const decision of ['adopt', 'ignore', 'halt', 'escalate']) {
    ok('reconcile/drift', { driftId: 'dr_7', class: 'missing-order', policyId: 'p', decision });
  }
  ok('reconcile/drift', drift);

  bad('reconcile/drift', {}, 'driftId');
  bad('reconcile/drift', { driftId: 'd', policyId: 'p' }, 'class');
  bad('reconcile/drift', { driftId: 'd', class: 'missing-order', decision: 'adopt' }, 'policyId');
  bad('reconcile/drift', { driftId: 'd', class: 'missing-order', policyId: 'p' }, 'decision');
  bad('reconcile/drift', { driftId: 'd', class: 'missing-order', policyId: 'p', decision: 'accepted' }, 'decision');
  bad('reconcile/drift', { ...drift, driftId: '' }, 'driftId');
  bad('reconcile/drift', { ...drift, field: 7 }, 'field');
  bad('reconcile/drift', { ...drift, local: Number.NaN }, 'local');
  bad('reconcile/drift', { ...drift, venue: Number.POSITIVE_INFINITY }, 'venue');
  bad('reconcile/drift', { ...drift, instrument: 7 }, 'instrument');
  bad('reconcile/drift', { ...drift, severity: 7 }, 'severity');
});

test('resolved pins decision, policy-only by, resulting seqs and outstanding', () => {
  ok('reconcile/resolved', { driftId: 'dr_7', decision: 'adopt', policyId: 'reconcile', by: 'policy' });
  ok('reconcile/resolved', {
    driftId: 'dr_7', decision: 'halt', policyId: 'reconcile', by: 'policy',
    resultingSeqs: [41, 42], outstanding: false,
  });
  for (const decision of ['adopt', 'ignore', 'halt', 'escalate']) {
    ok('reconcile/resolved', { driftId: 'd', decision, policyId: 'p', by: 'policy' });
  }

  bad('reconcile/resolved', {}, 'driftId');
  bad('reconcile/resolved', { driftId: 'd', policyId: 'p', by: 'policy' }, 'decision');
  bad('reconcile/resolved', { driftId: 'd', decision: 'accepted', policyId: 'p', by: 'policy' }, 'decision');
  bad('reconcile/resolved', { driftId: 'd', decision: 'adopt', by: 'policy' }, 'policyId');
  bad('reconcile/resolved', { driftId: 'd', decision: 'adopt', policyId: 'p' }, 'by');
  bad('reconcile/resolved', { driftId: 'd', decision: 'adopt', policyId: 'p', by: 'human' }, 'by');
  bad('reconcile/resolved', {
    driftId: 'd', decision: 'adopt', policyId: 'p', by: 'policy', resultingSeqs: '41',
  }, 'resultingSeqs');
  bad('reconcile/resolved', {
    driftId: 'd', decision: 'adopt', policyId: 'p', by: 'policy', resultingSeqs: [41, -1],
  }, 'resultingSeqs');
  bad('reconcile/resolved', {
    driftId: 'd', decision: 'adopt', policyId: 'p', by: 'policy', resultingSeqs: [1.5],
  }, 'resultingSeqs');
  const sparse = new Array<number>(2);
  sparse[0] = 41;
  bad('reconcile/resolved', {
    driftId: 'd', decision: 'adopt', policyId: 'p', by: 'policy', resultingSeqs: sparse,
  }, 'resultingSeqs');
  bad('reconcile/resolved', {
    driftId: 'd', decision: 'adopt', policyId: 'p', by: 'policy', outstanding: 'no',
  }, 'outstanding');
});

test('reconcile finished and failed report their counts and retryability', () => {
  ok('reconcile/finished', { driftCount: 0, unresolvedCount: 0 });
  ok('reconcile/finished', {
    driftCount: 2, unresolvedCount: 1, executorId: 'live:binance:spot', accountId: 'acc-live-02',
  });
  ok('reconcile/failed', { reason: 'venue timeout', retryable: true });
  ok('reconcile/failed', {
    reason: 'venue timeout', retryable: false, executorId: 'e', accountId: 'a',
  });

  bad('reconcile/finished', {}, 'driftCount');
  bad('reconcile/finished', { driftCount: 1 }, 'unresolvedCount');
  bad('reconcile/finished', { driftCount: -1, unresolvedCount: 0 }, 'driftCount');
  bad('reconcile/finished', { driftCount: 1, unresolvedCount: 1.5 }, 'unresolvedCount');
  bad('reconcile/finished', { driftCount: 1, unresolvedCount: 0, executorId: 7 }, 'executorId');
  bad('reconcile/failed', {}, 'reason');
  bad('reconcile/failed', { reason: '', retryable: true }, 'reason');
  bad('reconcile/failed', { reason: 'boom' }, 'retryable');
  bad('reconcile/failed', { reason: 'boom', retryable: 'yes' }, 'retryable');
  bad('reconcile/failed', { reason: 'boom', retryable: true, accountId: 7 }, 'accountId');
});

test('error raised/cleared carry code/scope/retryable/message', () => {
  ok('error/raised', { code: 'venue-down', scope: 'venue', retryable: true, message: 'ws closed' });
  ok('error/cleared', { code: 'venue-down', scope: 'venue', retryable: false, message: 'recovered' });

  bad('error/raised', {}, 'code');
  bad('error/raised', { code: '', scope: 'venue', retryable: true, message: 'x' }, 'code');
  bad('error/raised', { code: 'c', retryable: true, message: 'x' }, 'scope');
  bad('error/raised', { code: 'c', scope: '', retryable: true, message: 'x' }, 'scope');
  bad('error/raised', { code: 'c', scope: 'venue', message: 'x' }, 'retryable');
  bad('error/raised', { code: 'c', scope: 'venue', retryable: 'yes', message: 'x' }, 'retryable');
  bad('error/raised', { code: 'c', scope: 'venue', retryable: true }, 'message');
  bad('error/raised', { code: 'c', scope: 'venue', retryable: true, message: '' }, 'message');
  bad('error/raised', { code: 'c', scope: 'venue', retryable: true, message: 7 }, 'message');
  bad('error/cleared', { code: 'c', scope: 'venue', retryable: true, message: 'x', at: 1 }, 'at');
});

test('checkpoint, log, title and strategy revision are single-field facts', () => {
  ok('checkpoint/created', { coversThroughSeq: 500, projectionDigest: 'sha256:6b2f' });
  ok('checkpoint/created', { coversThroughSeq: 0, projectionDigest: 'sha256:6b2f' });
  ok('log/repaired', { truncatedToSeq: 498 });
  ok('log/repaired', { truncatedToSeq: 0 });
  ok('title/title', { title: 'BTC 突破策略' });
  ok('strategy/revision', { revision: 7, digest: 'sha256:6b2f' });
  ok('strategy/revision', { revision: 0, digest: 'sha256:6b2f' });

  bad('checkpoint/created', {}, 'coversThroughSeq');
  bad('checkpoint/created', { coversThroughSeq: 1 }, 'projectionDigest');
  bad('checkpoint/created', { coversThroughSeq: -1, projectionDigest: 'd' }, 'coversThroughSeq');
  bad('checkpoint/created', { coversThroughSeq: 1.5, projectionDigest: 'd' }, 'coversThroughSeq');
  bad('checkpoint/created', { coversThroughSeq: 1, projectionDigest: '' }, 'projectionDigest');
  bad('log/repaired', {}, 'truncatedToSeq');
  bad('log/repaired', { truncatedToSeq: -1 }, 'truncatedToSeq');
  bad('log/repaired', { truncatedToSeq: 1.5 }, 'truncatedToSeq');
  bad('title/title', {}, 'title');
  bad('title/title', { title: '' }, 'title');
  bad('title/title', { title: 7 }, 'title');
  bad('strategy/revision', {}, 'revision');
  bad('strategy/revision', { revision: 7 }, 'digest');
  bad('strategy/revision', { revision: -1, digest: 'd' }, 'revision');
  bad('strategy/revision', { revision: 1.5, digest: 'd' }, 'revision');
  bad('strategy/revision', { revision: 7, digest: '' }, 'digest');
});

test('account config carries margin and position mode', () => {
  ok('account/config', { executorId: 'e', accountId: 'a', marginMode: 'isolated', positionMode: 'hedge' });
  ok('account/config', { executorId: 'e', accountId: 'a', marginMode: 'cross' });
  bad('account/config', { executorId: 'e' }, 'accountId');
  bad('account/config', { executorId: 'e', accountId: 'a', marginMode: 'bad' }, 'marginMode');
  bad('account/config', { executorId: 'e', accountId: 'a', positionMode: 'bad' }, 'positionMode');
});

test('covers exactly the catalog types of the ten account groups', () => {
  const groups: ReadonlySet<string> = new Set([
    'order', 'fill', 'book', 'reconcile', 'error', 'checkpoint', 'log', 'title', 'strategy', 'account',
  ]);
  const catalog = EXECUTOR_EVENT_TYPES.filter((type) => groups.has(groupOf(type)));
  expect(catalog).toHaveLength(23);
  expect([...ACCOUNT_PAYLOAD_TYPES].sort()).toEqual([...catalog].sort());
  for (const type of ACCOUNT_PAYLOAD_TYPES) {
    expect(groups.has(type.slice(0, type.indexOf('/')))).toBe(true);
  }
  const invalidSamples: Readonly<Record<string, unknown>> = {
    'order/intent': {},
    'order/ack': { clientOrderId: 'c', status: 'intent' },
    'order/partial': { clientOrderId: 'c', status: 'ack' },
    'order/filled': { clientOrderId: 'c', status: 'partial' },
    'order/canceled': { clientOrderId: 'c', status: 'filled' },
    'order/rejected': { clientOrderId: 'c', status: 'canceled' },
    'order/unknown': { clientOrderId: 'c', status: 'rejected' },
    'order/adopted': { clientOrderId: 'c', status: 'unknown' },
    'fill/fill': {},
    'book/snapshot': {},
    'reconcile/started': {},
    'reconcile/snapshot': {},
    'reconcile/drift': {},
    'reconcile/resolved': {},
    'reconcile/finished': {},
    'reconcile/failed': {},
    'error/raised': {},
    'error/cleared': {},
    'checkpoint/created': {},
    'log/repaired': {},
    'title/title': {},
    'strategy/revision': {},
    'account/config': {},
  };
  for (const type of catalog) {
    const sample = invalidSamples[type];
    expect(sample).toBeDefined();
    const error = caught(() => { assertAccountPayload(type, sample); });
    expect(error).toBeInstanceOf(SessionFormatError);
    expect((error as SessionFormatError).code).toBe('invalid-event');
  }
});

test('unknown groups and unknown types are unknown-event, not invalid-event', () => {
  for (const type of [
    'order/submitted', 'order/expired', 'fill/filled', 'session/started',
    'reconcile/assigned', 'book/snapshots', 'nope',
  ]) {
    const error = caught(() => { assertAccountPayload(type, {}); });
    expect(error).toBeInstanceOf(SessionFormatError);
    expect((error as SessionFormatError).code).toBe('unknown-event');
    expect(String((error as Error).message)).toContain('unknown');
  }
});

test('only plain objects are payloads', () => {
  for (const data of [null, undefined, [], 'human', 1, true]) {
    const error = caught(() => { assertAccountPayload('title/title', data); });
    expect((error as SessionFormatError).code).toBe('invalid-event');
    expect(String((error as Error).message)).toContain('plain object');
  }
  const bare = Object.assign(Object.create(null) as Record<string, unknown>, { title: 'BTC' });
  ok('title/title', bare);
  const instance = new (class { readonly title = 'BTC'; })();
  bad('title/title', instance, 'plain object');
});

test('unknown keys are rejected except on executor-owned order/fill records', () => {
  ok('order/intent', { clientOrderId: 'c', status: 'intent', venueTime: 1 });
  ok('fill/fill', { ...fill, leverage: 2 });
  bad('book/snapshot', { executorId: 'e', accountId: 'a', source: 'venue', orders: [] }, 'orders');
  bad('reconcile/started', { reconcileId: 'r', driftId: 'd' }, 'driftId');
  bad('reconcile/snapshot', { executorId: 'e', accountId: 'a', source: 'venue', at: 1 }, 'at');
  bad('reconcile/drift', { ...drift, localState: {} }, 'localState');
  bad('reconcile/resolved', {
    driftId: 'd', decision: 'adopt', policyId: 'p', by: 'policy', resolver: 'human',
  }, 'resolver');
  bad('reconcile/finished', { driftCount: 0, unresolvedCount: 0, round: 1 }, 'round');
  bad('reconcile/failed', { reason: 'boom', retryable: true, code: 'x' }, 'code');
  bad('error/raised', {
    code: 'c', scope: 'venue', retryable: true, message: 'x', details: {},
  }, 'details');
  bad('checkpoint/created', { coversThroughSeq: 1, projectionDigest: 'd', at: 1 }, 'at');
  bad('log/repaired', { truncatedToSeq: 1, reason: 'torn' }, 'reason');
  bad('title/title', { title: 'BTC', by: 'human:lxy' }, 'by');
  bad('strategy/revision', { revision: 7, digest: 'd', strategyId: 'st_1' }, 'strategyId');
});

test('guards assert but do not return a value', () => {
  const result: unknown = assertAccountPayload('title/title', { title: 'BTC' });
  expect(result).toBeUndefined();
  const data = { title: 'BTC' };
  assertAccountPayload('title/title', data);
  expect(data.title).toBe('BTC');
});

test('payload errors are invalid-event with the label and field in the detail', () => {
  const missing = caught(() => { assertAccountPayload('fill/fill', {}); });
  expect(missing).toBeInstanceOf(SessionFormatError);
  expect((missing as SessionFormatError).code).toBe('invalid-event');
  expect(String((missing as Error).message)).toContain('fill.fillId');

  const mismatch = caught(() => {
    assertAccountPayload('order/ack', { clientOrderId: 'c', status: 'filled' });
  });
  expect(String((mismatch as Error).message)).toContain('invalid-event: order ack.status');

  const decision = caught(() => {
    assertAccountPayload('reconcile/drift', { driftId: 'd', class: 'c', policyId: 'p', decision: 'x' });
  });
  expect(String((decision as Error).message)).toContain('invalid-event: reconcile drift.decision');
});
