import { expect, it } from 'vitest';
import type { PendingExecutorEvent } from 'dsh-invest-executor';
import type { ExecutorSessionHandle } from 'dsh-invest-executor-session';
import type { ComposedAccount, ExecutorEvent, ExecutorSessionHeader } from 'dsh-invest-executor-session-format';
import { reconcileSession } from '../../../src/host/trading/executor-session-reconcile.ts';
import type { OpenedExecution } from '../../../src/host/trading/executor-host.ts';

const ACCOUNT: ComposedAccount = {
  executorId: 'paper:binance:spot',
  pluginId: 'binance',
  kind: 'spot',
  mode: 'paper',
  venue: 'binance',
  accountId: 'a1',
  accountRef: 'paper:a1',
  instruments: [{ venue: 'binance', ticker: 'BTC/USDT' }],
};

function header(policyId: string): ExecutorSessionHeader {
  return {
    v: 4,
    kind: 'header',
    sessionId: 'exs_1',
    seq: 0,
    createdAt: 1,
    by: 'human',
    timezone: 'UTC',
    restore: 'auto',
    agents: [],
    accounts: [ACCOUNT],
    policies: { reconcile: { version: 1, value: { id: policyId } } },
    generation: 1,
  };
}

const orderIntent: ExecutorEvent = {
  v: 2,
  seq: 1,
  at: 1,
  type: 'order/intent',
  data: {
    clientOrderId: 'c1', status: 'intent', executorId: ACCOUNT.executorId,
    accountId: ACCOUNT.accountId, mode: 'paper', qty: 1, price: 10,
  },
};

function rig(options: {
  policyId?: string;
  events?: readonly ExecutorEvent[];
  openOrders?: ReadonlyArray<unknown>;
  reconcileOk?: boolean;
  snapshot?: { cash: number; positions: readonly unknown[]; equity?: number };
  snapshotSession?: { cash: number; positions: readonly unknown[]; equity?: number };
}) {
  const appended: PendingExecutorEvent[] = [];
  const handle = {
    id: 'exs_1',
    header: header(options.policyId ?? 'auto-review'),
    lastSeq: 1,
    state: 'running',
    async *events() { for (const event of options.events ?? [orderIntent]) yield event; },
  } as unknown as ExecutorSessionHandle;
  const trading = {
    async reconcile() {
      return options.reconcileOk === false
        ? { ok: false, message: 'venue-out-of-sync' }
        : { ok: true };
    },
    async openOrders() { return options.openOrders ?? []; },
    ...(options.snapshot === undefined ? {} : { async snapshot() { return options.snapshot; } }),
    ...(options.snapshotSession === undefined ? {} : {
      async snapshotExecutorSession() { return options.snapshotSession; },
    }),
  };
  const opened = { trading, tradingAccount: {} } as unknown as OpenedExecution;
  return {
    appended,
    run: () => reconcileSession({
      handle,
      append: async (event) => { appended.push(event); },
      openTrading: async () => opened,
      now: () => 5_000,
    }),
  };
}

const typesOf = (appended: readonly PendingExecutorEvent[]): string[] => appended.map((event) => event.type);

/** 一笔已经落进本地账本的 paper 持仓；对账要拿它和 venue 的会话级快照比。 */
const localFilled: ExecutorEvent = {
  v: 2, seq: 1, at: 1, type: 'book/snapshot',
  data: {
    executorId: ACCOUNT.executorId, accountId: ACCOUNT.accountId, source: 'venue',
    positions: [{ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, qty: 1, avg: 100, mark: 101, notional: 101 }],
    balances: { currency: 'USDT', cash: 9_900, equity: 10_001 },
  },
};

it('paper 对账读会话级快照，不会把已成交的持仓判成外部仓位', async () => {
  const { appended, run } = rig({
    events: [localFilled],
    // 账户级快照是现金账户的「起始现金 + 空持仓」，拿它比会把持仓抹掉。
    snapshot: { cash: 9_900, positions: [] },
    snapshotSession: {
      cash: 9_900,
      equity: 10_001,
      positions: [{ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, qty: 1, avgPrice: 100, markPrice: 101 }],
    },
  });

  const report = await run();

  expect(report).toMatchObject({ checked: 1, drift: 0, resolved: 0, failed: 0 });
  const reconcileSnapshot = appended.find((event) => event.type === 'reconcile/snapshot');
  expect((reconcileSnapshot?.data as { positions?: readonly unknown[] }).positions).toHaveLength(1);
  expect(typesOf(appended)).not.toContain('reconcile/drift');
  expect(typesOf(appended)).not.toContain('fill/fill');
});

it('adopts an external order, ignores a missing local order and resolves with policy decisions', async () => {
  const { appended, run } = rig({ openOrders: [{ id: 'venue-1' }] });
  const report = await run();
  expect(report).toEqual({ checked: 1, drift: 2, resolved: 2, failed: 0 });
  expect(typesOf(appended)).toEqual([
    'reconcile/started',
    'reconcile/snapshot',
    'reconcile/drift',
    'reconcile/resolved',
    'reconcile/drift',
    'order/adopted',
    'reconcile/resolved',
    'reconcile/finished',
  ]);
  const decisions = appended
    .filter((event) => event.type === 'reconcile/resolved')
    .map((event) => (event.data as { decision: string }).decision);
  expect(decisions.sort()).toEqual(['adopt', 'ignore']);
  const adopted = appended.find((event) => event.type === 'order/adopted');
  expect(adopted?.data).toMatchObject({ clientOrderId: 'venue-1', source: 'external' });
});

const externalPosition = {
  cash: 10,
  positions: [{ instrument: { venue: 'binance', ticker: 'ETH/USDT' }, qty: 1, avgPrice: 3_000, markPrice: 3_100 }],
};

it('adopts an external position: venue 快照写回账本，不再只是挂一条外部单', async () => {
  const { appended, run } = rig({ events: [], snapshot: externalPosition });
  const report = await run();
  expect(report).toMatchObject({ checked: 1, drift: 1, resolved: 1, failed: 0 });
  const drift = appended.find((event) => event.type === 'reconcile/drift');
  expect(drift?.data).toMatchObject({
    class: 'external-position',
    field: 'position',
    instrument: { venue: 'binance', ticker: 'ETH/USDT' },
    local: '0',
    venue: '1',
    decision: 'adopt',
  });
  const fill = appended.find((event) => event.type === 'fill/fill');
  expect(fill?.data).toMatchObject({
    instrument: { venue: 'binance', ticker: 'ETH/USDT' },
    side: 'buy',
    qty: 1,
    price: 3_000,
    fee: 0,
    source: 'external',
    executorId: ACCOUNT.executorId,
    accountId: ACCOUNT.accountId,
    mode: 'paper',
  });
  const book = appended.find((event) => event.type === 'book/snapshot');
  expect(book?.data).toMatchObject({
    executorId: ACCOUNT.executorId,
    accountId: ACCOUNT.accountId,
    source: 'venue',
    positions: [{ instrument: { venue: 'binance', ticker: 'ETH/USDT' }, qty: 1 }],
  });
  // 外部持仓不是一张可挂的单：不写 order/adopted。
  expect(appended.some((event) => event.type === 'order/adopted')).toBe(false);
});

it('部分差异按隐含价格落外部成交，成本基础不被整仓均价带偏', async () => {
  const localBook: ExecutorEvent = {
    v: 2,
    seq: 2,
    at: 2,
    type: 'book/snapshot',
    data: {
      executorId: ACCOUNT.executorId,
      accountId: ACCOUNT.accountId,
      source: 'venue',
      positions: [{ instrument: { venue: 'binance', ticker: 'ETH/USDT' }, qty: 1, avg: 2_000 }],
      balances: { currency: 'USDT', cash: 10, equity: 2_010 },
    },
  };
  const { appended, run } = rig({
    events: [localBook],
    snapshot: { cash: 10, positions: [{ instrument: { venue: 'binance', ticker: 'ETH/USDT' }, qty: 2, avgPrice: 2_500, markPrice: 2_600 }] },
  });
  await run();
  const fill = appended.find((event) => event.type === 'fill/fill');
  // (2500 * 2 - 2000 * 1) / (2 - 1) = 3000
  expect(fill?.data).toMatchObject({ qty: 1, price: 3_000, side: 'buy', source: 'external' });
});

it('已经采纳过的外部挂单不再重复采纳', async () => {
  const adopted: ExecutorEvent = {
    v: 2,
    seq: 2,
    at: 2,
    type: 'order/adopted',
    data: {
      clientOrderId: 'venue-1', status: 'adopted', source: 'external',
      executorId: ACCOUNT.executorId, accountId: ACCOUNT.accountId,
    },
  };
  const { appended, run } = rig({ events: [adopted], openOrders: [{ id: 'venue-1' }] });
  await run();
  expect(appended.some((event) => event.type === 'reconcile/drift')).toBe(false);
  expect(appended.some((event) => event.type === 'order/adopted')).toBe(false);
});

it('本地账本与交易所一致时仍回写一帧 venue book，供详情页跟随', async () => {
  const localBook: ExecutorEvent = {
    v: 2,
    seq: 2,
    at: 2,
    type: 'book/snapshot',
    data: {
      executorId: ACCOUNT.executorId,
      accountId: ACCOUNT.accountId,
      source: 'venue',
      positions: [{ instrument: { venue: 'binance', ticker: 'ETH/USDT' }, qty: 1, avg: 3_000 }],
      balances: { currency: 'USDT', cash: 10, equity: 3_110 },
    },
  };
  const { appended, run } = rig({ events: [localBook], snapshot: externalPosition });
  await run();
  expect(appended.some((event) => event.type === 'reconcile/drift')).toBe(false);
  // 没有漂移也要回写：视图里的账户/持仓只认 book，不回写就永远停在旧快照。
  expect(appended.filter((event) => event.type === 'book/snapshot')).toHaveLength(1);
});

it('halts on drift: latches the kill switch before resolving', async () => {
  const { appended, run } = rig({ policyId: 'halt', openOrders: [] });
  await run();
  const kill = appended.findIndex((event) => event.type === 'risk/kill-switch');
  const resolved = appended.findIndex((event) => event.type === 'reconcile/resolved');
  expect(kill).toBeGreaterThan(-1);
  expect(kill).toBeLessThan(resolved);
  expect(appended[kill]?.data).toMatchObject({ latched: true });
  expect((appended[resolved]?.data as { decision: string }).decision).toBe('halt');
  expect(appended.some((event) => String(event.type) === 'reconcile/assigned')).toBe(false);
});

it('escalates an unresolved venue mismatch as outstanding', async () => {
  const { appended, run } = rig({ policyId: 'record', reconcileOk: false, openOrders: [] });
  await run();
  const resolved = appended.find((event) => event.type === 'reconcile/resolved');
  expect(resolved?.data).toMatchObject({ decision: 'escalate', outstanding: true, policyId: 'record' });
  const drift = appended.find((event) => event.type === 'reconcile/drift');
  expect(drift?.data).toMatchObject({
    class: 'venue-mismatch', executorId: ACCOUNT.executorId, accountId: ACCOUNT.accountId, policyId: 'record',
  });
});

it('records a venue failure as retryable and finishes the round', async () => {
  const appended: PendingExecutorEvent[] = [];
  const handle = {
    id: 'exs_1',
    header: header('record'),
    lastSeq: 1,
    state: 'running',
    async *events() { yield orderIntent; },
  } as unknown as ExecutorSessionHandle;
  const report = await reconcileSession({
    handle,
    append: async (event) => { appended.push(event); },
    openTrading: async () => { throw new Error('missing'); },
    now: () => 1,
  });
  expect(report.failed).toBe(1);
  expect(typesOf(appended)).toEqual(['reconcile/failed']);
  expect(appended[0]?.data).toMatchObject({ retryable: true, reason: 'open-failed' });
});

it('writes venue positions and balances with the snapshot', async () => {
  const { appended, run } = rig({
    openOrders: [],
    snapshot: {
      cash: 1000, equity: 1100,
      positions: [{ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, qty: 1, avgPrice: 100 }],
    },
  });
  await run();
  const snapshot = appended.find((event) => event.type === 'reconcile/snapshot');
  expect(snapshot?.data).toMatchObject({
    positions: [{ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, qty: 1, avg: 100 }],
    balances: { cash: 1000, equity: 1100 },
  });
});

it('adopts an external order into the book once per account', async () => {
  const { appended, run } = rig({
    openOrders: [{ id: 'venue-1' }, { id: 'venue-2' }],
    snapshot: { cash: 1000, positions: [{ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, qty: 1, avgPrice: 100 }] },
  });
  await run();
  expect(appended.filter((event) => event.type === 'order/adopted')).toHaveLength(2);
  expect(appended.filter((event) => event.type === 'book/snapshot')).toHaveLength(1);
  expect(appended.find((event) => event.type === 'book/snapshot')?.data).toMatchObject({
    source: 'venue', positions: [{ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, qty: 1, avg: 100 }],
  });
});
