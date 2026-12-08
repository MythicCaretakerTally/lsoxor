import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFileStore } from '../../../src/host/trading/file-store.ts';
import { createExecutorSessionJournal, type ExecutorSessionJournal } from '../../../src/host/trading/journal.ts';
import { createOrderGate } from '../../../src/host/trading/order-gate.ts';
import { createPaperExecutor } from './paper-ledger.ts';
import { createFullAccessRule, createHumanApprovalRule, type RiskRule } from '../../../src/host/trading/risk.ts';
import {
  DEFAULT_RISK_LIMITS,
  parseAccount,
  parseExecutorSession,
  type OrderIntent,
  type TradingAccount,
  type ExecutorSession,
} from '../../../src/shared/trading/index.ts';

let root = '';
let journal: ExecutorSessionJournal;
let gate: ReturnType<typeof createOrderGate>;

function account(): TradingAccount {
  const parsed = parseAccount({
    id: 'a1', label: 'paper', executorId: 'paper', mode: 'paper', balance: 1000,
    limits: { ...DEFAULT_RISK_LIMITS, maxOrderNotional: 100000, maxDailyNotional: 100000, maxPositionNotional: 100000, symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }] },
  });
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.value;
}

function executorSession(status: ExecutorSession['status'] = 'running', riskRuleId: ExecutorSession['riskRuleId'] = 'full-access'): ExecutorSession {
  const parsed = parseExecutorSession({
    id: 'r1', slug: 'btc-breakout', name: 'BTC 突破', strategyId: 'pf1',
    execution: { kind: 'paper', accounts: [{ accountId: 'a1', executorId: 'paper:binance:spot', initialCash: 1000 }] }, status, riskRuleId,
  });
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.value;
}

function intent(overrides: Partial<Extract<OrderIntent, { type: 'limit' }>> = {}): OrderIntent {
  return {
    clientOrderId: 'c1', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' },
    side: 'buy', type: 'limit', qty: 0.01, limitPrice: 60000, basis: 'sig',
    ...overrides,
  };
}

const ask: RiskRule = { id: 'test:ask', evaluate: () => ({ decision: 'ask', code: 'need-human', detail: 'ask' }) };

const CONFIG = { limits: { ...DEFAULT_RISK_LIMITS, maxOrderNotional: 100000, maxDailyNotional: 100000, maxPositionNotional: 100000, symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }] } };

function makeGate(rule: RiskRule = createFullAccessRule()) {
  return createOrderGate({
    rule,
    executor: createPaperExecutor({ now: () => 1000 }),
    journal,
    now: () => 1000,
  });
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-invest-gate-'));
  journal = createExecutorSessionJournal({ store: createFileStore({ root }), executorSessionId: 'r1', now: () => 1000 });
  gate = makeGate();
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('order gate', () => {
  it('requests approval only after an ask verdict and maps its outcome', async () => {
    const asked: string[] = [];
    const human = makeGate(createHumanApprovalRule());
    const allowed = await human.place({
      config: CONFIG, account: account(), executorSession: executorSession('running', 'human-approval'), intent: intent(),
      requestApproval: async () => { asked.push('allowed'); return 'allowed-once'; },
    });
    expect(allowed).toMatchObject({ ok: true });
    expect(asked).toEqual(['allowed']);

    const rejected = await human.place({
      config: CONFIG, account: account(), executorSession: executorSession('running', 'human-approval'), intent: intent({ clientOrderId: 'c2' }),
      requestApproval: async () => { asked.push('rejected'); return 'rejected'; },
    });
    expect(rejected).toMatchObject({ ok: false, code: 'approval-rejected' });
    expect(asked).toEqual(['allowed', 'rejected']);
  });

  it('uses the default clock and treats a non-Error approval throw as unavailable', async () => {
    const defaultClock = createOrderGate({
      rule: createFullAccessRule(), executor: createPaperExecutor(), journal,
    });
    await expect(defaultClock.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once' }))
      .resolves.toMatchObject({ ok: true });
    const human = makeGate(createHumanApprovalRule());
    await expect(human.place({ config: CONFIG, account: account(), executorSession: executorSession('running', 'human-approval'), intent: intent({ clientOrderId: 'c-string' }), requestApproval: async () => { throw 'no'; } }))
      .resolves.toMatchObject({ ok: false, code: 'approval-unavailable' });
  });

  it('fails closed when an ask has neither approval nor a callback', async () => {
    const human = makeGate(createHumanApprovalRule());
    const result = await human.place({
      config: CONFIG, account: account(), executorSession: executorSession('running', 'human-approval'), intent: intent(),
    });
    expect(result).toMatchObject({ ok: false, code: 'approval-unavailable' });
  });

  it('uses a precomputed approval without calling the callback', async () => {
    let asked = 0;
    const human = makeGate(createHumanApprovalRule());
    const result = await human.place({
      config: CONFIG, account: account(), executorSession: executorSession('running', 'human-approval'), intent: intent(), approval: 'allowed-once',
      requestApproval: async () => { asked += 1; return 'rejected'; },
    });
    expect(result).toMatchObject({ ok: true });
    expect(asked).toBe(0);
  });

  it('does not ask for a denied order', async () => {
    let asked = 0;
    const human = makeGate(createHumanApprovalRule());
    const denied = await human.place({
      config: CONFIG, account: account(), executorSession: executorSession('running', 'human-approval'),
      intent: intent({ instrument: { venue: 'binance', ticker: 'DOGE/USDT' } }),
      requestApproval: async () => { asked += 1; return 'allowed-once'; },
    });
    expect(denied).toMatchObject({ ok: false, code: 'symbol-not-allowed' });
    expect(asked).toBe(0);
  });

  it('treats a thrown approval as unavailable', async () => {
    const human = makeGate(createHumanApprovalRule());
    const result = await human.place({
      config: CONFIG, account: account(), executorSession: executorSession('running', 'human-approval'), intent: intent(),
      requestApproval: async () => { throw new Error('boom'); },
    });
    expect(result).toMatchObject({ ok: false, code: 'approval-unavailable' });
  });

  it('fills and journals intent + fill', async () => {
    const result = await gate.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once' });
    expect(result).toMatchObject({ ok: true });
    const journalRead = await journal.read('transactions');
    expect(journalRead.records.map((record) => record.type)).toEqual(['intent', 'fill']);
  });

  it('rejects an intent from another executorSession/account', async () => {
    const result = await gate.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent({ accountId: 'other' }), approval: 'allowed-once' });
    expect(result).toMatchObject({ ok: false, code: 'bad-args' });
  });

  it('rejects a paused executorSession before writing', async () => {
    const result = await gate.place({ config: CONFIG, account: account(), executorSession: executorSession('stopped'), intent: intent(), approval: 'allowed-once' });
    expect(result).toMatchObject({ ok: false, code: 'session-not-running' });
    await expect(journal.read('transactions')).resolves.toMatchObject({ records: [] });
  });

  it('requires approval when the selected rule asks', async () => {
    const askGate = makeGate(ask);
    await expect(askGate.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'unavailable' }))
      .resolves.toMatchObject({ ok: false, code: 'approval-unavailable' });
    await expect(askGate.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'rejected' }))
      .resolves.toMatchObject({ ok: false, code: 'approval-rejected' });
    // 人批之后同一单可以执行（clientOrderId 换一个，避免重复命中）。
    await expect(askGate.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent({ clientOrderId: 'c-human' }), approval: 'allowed-once' }))
      .resolves.toMatchObject({ ok: true });
  });

  it('fails closed when human approval is unavailable or rejected', async () => {
    const human = makeGate(createHumanApprovalRule());
    await expect(human.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'unavailable' }))
      .resolves.toMatchObject({ ok: false, code: 'approval-unavailable' });
    await expect(human.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'rejected' }))
      .resolves.toMatchObject({ ok: false, code: 'approval-rejected' });
  });

  it('returns the existing fill for a duplicate clientOrderId', async () => {
    const first = await gate.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once' });
    const second = await gate.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once' });
    expect(first).toMatchObject({ ok: true, duplicate: false });
    expect(second).toMatchObject({ ok: true, duplicate: true });
    expect((await journal.read('transactions')).records).toHaveLength(2);
  });

  it('passes a full exposure/day/market snapshot into risk', async () => {
    const result = await gate.place({
      config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once',
      exposure: { positions: [], drawdownPct: 1, consecutiveLosses: 1 },
      day: { filledNotional: 1, acceptedOrders: 1, pnl: 1 },
      market: { sourceState: 'ready', slippageBps: 1 },
    });
    expect(result).toMatchObject({ ok: true });
  });

  it('denies everything while the kill switch is latched', async () => {
    const result = await gate.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once', killSwitch: true });
    expect(result).toMatchObject({ ok: false, code: 'kill-switch' });
    await expect(journal.read('transactions')).resolves.toMatchObject({ records: [] });
  });

  it('passes a configured risk timeout through', async () => {
    const timed = createOrderGate({
      rule: createFullAccessRule(),
      executor: createPaperExecutor({ now: () => 1000 }),
      journal,
      now: () => 1000,
      timeoutMs: 1000,
    });
    await expect(timed.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once' })).resolves.toMatchObject({ ok: true });
  });

  it('evaluates risk against the supplied executorSession limits, not only the account limits', async () => {
    // 账户允许 100000,但这一单的 Executor Session 上限是 100 → 拒绝。
    const capped = { ...DEFAULT_RISK_LIMITS, maxOrderNotional: 100, symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }] };
    await expect(gate.place({ config: { limits: capped }, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once' }))
      .resolves.toMatchObject({ ok: false, code: 'max-order-notional' });
    // 同一笔、用默认 config 时能过:拒绝来自 limits,不是账户。
    await expect(gate.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent({ clientOrderId: 'c2' }), approval: 'allowed-once' }))
      .resolves.toMatchObject({ ok: true });
  });

  it('dry executorSession does not write or place', async () => {
    const result = await gate.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once', dryRun: true });
    expect(result).toMatchObject({ ok: true, dryRun: true });
    await expect(journal.read('transactions')).resolves.toMatchObject({ records: [] });
  });

  it('marks a network failure as unknown and never retries it automatically', async () => {
    const flaky = createOrderGate({
      rule: createFullAccessRule(),
      executor: { async place() { throw new Error('fetch failed'); } },
      journal,
      now: () => 1000,
    });
    const first = await flaky.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once' });
    expect(first).toMatchObject({ ok: false, code: 'order-unknown' });
    const transactions = await journal.read('transactions');
    expect(transactions.records.some((record) => record.type === 'order-unknown')).toBe(true);
    await expect(flaky.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once' })).resolves.toMatchObject({ ok: false, code: 'order-unknown' });
    expect((await journal.read('transactions')).records.filter((record) => record.type === 'order-unknown')).toHaveLength(1);

    const orders = new Map([['c1', { clientOrderId: 'c1', qty: 1, status: 'unknown' as const, filledQty: 0, filledNotional: 0, feeNotional: 0, fills: [], lastSeq: 1 }]]);
    const restored = createOrderGate({ rule: createFullAccessRule(), executor: { async place() { throw new Error('must not run'); } }, journal, now: () => 1000, orders });
    await expect(restored.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once' })).resolves.toMatchObject({ ok: false, code: 'order-unknown' });
  });

  it('folds a non-Error executor throw into execution-failed', async () => {
    const gate = createOrderGate({
      rule: createFullAccessRule(),
      executor: { async place() { throw 'boom'; } },
      journal,
      now: () => 1000,
    });
    await expect(gate.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once' })).resolves.toMatchObject({ ok: false, code: 'execution-failed' });
  });

  it('maps executor rejection to a failure', async () => {
    const oversized = intent({ qty: 1 });
    const result = await gate.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: oversized, approval: 'allowed-once' });
    expect(result).toMatchObject({ ok: false, code: 'insufficient-funds' });
  });
  function gateWith(executor: { place: () => Promise<unknown>; orderTypes?: readonly ('limit' | 'market')[]; orderEntryTypes?: readonly string[]; timeInForces?: readonly ('GTC' | 'IOC' | 'FOK')[]; postOnly?: boolean }): ReturnType<typeof createOrderGate> {
    return createOrderGate({
      rule: createFullAccessRule(),
      executor: executor as never,
      journal,
      now: () => 1000,
    });
  }

  function marketIntent(): OrderIntent {
    return {
      clientOrderId: 'c-market', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' },
      side: 'buy', type: 'market', qty: 0.01, referencePrice: 60000, basis: 'sig',
    };
  }

  it('rejects a live market order even when the executor supports market', async () => {
    const liveRun: ExecutorSession = { ...executorSession(), execution: { kind: 'live', accountId: 'a1' } };
    const result = await gateWith({ orderTypes: ['limit', 'market'], place: async () => ({}) }).place({
      account: account(), executorSession: liveRun, intent: marketIntent(), approval: 'allowed-once',
    });
    expect(result).toMatchObject({ ok: false, code: 'market-not-allowed-live' });
  });

  it('rejects market when the account is live even if the executorSession is not', async () => {
    const liveAccount: TradingAccount = { ...account(), executorId: 'binance', mode: 'live' };
    const result = await gateWith({ orderTypes: ['limit', 'market'], place: async () => ({}) }).place({
      account: liveAccount, executorSession: executorSession(), intent: marketIntent(), approval: 'allowed-once',
    });
    expect(result).toMatchObject({ ok: false, code: 'market-not-allowed-live' });
  });

  it('rejects a live notional order even when advertised; allows paper when advertised', async () => {
    const notionalIntent: OrderIntent = { ...marketIntent(), qty: 0.008334, notional: 500 };
    const executorTypes = { orderEntryTypes: ['limit', 'market', 'notional'], place: async () => ({}) };
    const liveRun: ExecutorSession = { ...executorSession(), execution: { kind: 'live', accountId: 'a1' } };
    const live = await gateWith(executorTypes).place({
      account: account(), executorSession: liveRun, intent: notionalIntent, approval: 'allowed-once',
    });
    expect(live).toMatchObject({ ok: false, code: 'market-not-allowed-live' });
    const paper = await gateWith(executorTypes).place({
      account: account(), executorSession: executorSession(), intent: notionalIntent, approval: 'allowed-once', config: CONFIG,
    });
    expect(paper.ok).toBe(true);
  });

  it('rejects notional when the executor does not advertise it', async () => {
    const result = await gateWith({ orderEntryTypes: ['limit', 'market'], place: async () => ({}) }).place({
      account: account(), executorSession: executorSession(),
      intent: { ...marketIntent(), qty: 0.008334, notional: 500 }, approval: 'allowed-once',
    });
    expect(result).toMatchObject({ ok: false, code: 'order-type-not-supported' });
  });

  it('allows an exchange-side stop-market on a live account when advertised', async () => {
    const liveRun: ExecutorSession = { ...executorSession(), execution: { kind: 'live', accountId: 'a1' } };
    const result = await gateWith({
      orderTypes: ['limit'], orderEntryTypes: ['limit', 'stop-market'],
      place: async () => ({}),
    }).place({
      account: account(), executorSession: liveRun, config: CONFIG,
      intent: { ...marketIntent(), stopPrice: 59000, stopKind: 'stop' }, approval: 'allowed-once',
    });
    expect(result.ok).toBe(true);
  });

  it('rejects a conditional type the executor does not advertise', async () => {
    const result = await gateWith({ orderTypes: ['limit'], orderEntryTypes: ['limit'], place: async () => ({}) }).place({
      account: account(), executorSession: executorSession(),
      intent: { ...marketIntent(), stopPrice: 59000 }, approval: 'allowed-once',
    });
    expect(result).toMatchObject({ ok: false, code: 'order-type-not-supported' });
  });

  it('rejects market when the executor advertises only limit', async () => {
    const result = await gateWith({ orderTypes: ['limit'], place: async () => ({}) }).place({
      account: account(), executorSession: executorSession(), intent: marketIntent(), approval: 'allowed-once',
    });
    expect(result).toMatchObject({ ok: false, code: 'market-not-supported' });
  });


  it('records a resting order and returns it instead of a fill', async () => {
    const resting = {
      resting: true as const, clientOrderId: 'c1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' },
      side: 'buy' as const, type: 'limit' as const, qty: 0.01, price: 60000, filledQty: 0, createdAt: 1000,
    };
    const placed: OrderIntent[] = [];
    const gate2 = createOrderGate({
      rule: createFullAccessRule(),
      executor: { async place(value) { placed.push(value); return resting; } },
      journal, now: () => 1000,
    });
    const first = await gate2.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once' });
    expect(first).toMatchObject({ ok: true, duplicate: false, order: { clientOrderId: 'c1' } });
    const transactions = await journal.read('transactions');
    expect(transactions.records.some((record) => record.type === 'order-accepted')).toBe(true);
    expect(transactions.records.some((record) => record.type === 'fill')).toBe(false);

    const second = await gate2.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once' });
    expect(second).toMatchObject({ ok: true, duplicate: true, order: { clientOrderId: 'c1' } });
    expect(placed).toHaveLength(1);
  });

  it('records the filled part of a partially filled acceptance before the resting order', async () => {
    const gate2 = createOrderGate({
      rule: createFullAccessRule(),
      executor: {
        async place() {
          return {
            resting: true as const, clientOrderId: 'c1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' },
            side: 'buy' as const, type: 'limit' as const, qty: 0.01, price: 60000,
            filledQty: 0.004, filledNotional: 240, feeNotional: 0.1, createdAt: 1000,
          };
        },
      },
      journal, now: () => 1000,
    });
    await gate2.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once' });
    const types = (await journal.read('transactions')).records.map((record) => record.type);
    expect(types).toEqual(['intent', 'fill', 'order-accepted']);
    const fill = (await journal.read('transactions')).records.find((record) => record.type === 'fill')!;
    expect(fill['fill']).toMatchObject({ qty: 0.004, price: 60000, notional: 240, feeNotional: 0.1 });
  });

  it('skips the partial fill when the acceptance did not report an amount', async () => {
    const gate2 = createOrderGate({
      rule: createFullAccessRule(),
      executor: {
        async place() {
          return {
            resting: true as const, clientOrderId: 'c1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' },
            side: 'buy' as const, type: 'limit' as const, qty: 0.01, price: 60000,
            filledQty: 0.004, createdAt: 1000,
          };
        },
      },
      journal, now: () => 1000,
    });
    await gate2.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once' });
    expect((await journal.read('transactions')).records.some((record) => record.type === 'fill')).toBe(false);
  });

  it('answers a duplicate from the restored journal state', async () => {
    const filled = new Map([['c1', {
      clientOrderId: 'c1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy' as const, qty: 0.01,
      status: 'filled' as const, filledQty: 0.01, filledNotional: 600, feeNotional: 0,
      fills: [{ clientOrderId: 'c1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy' as const, qty: 0.01, price: 60000, notional: 600, at: 1000 }],
      lastSeq: 2,
    }]]);
    const gate2 = createOrderGate({ rule: createFullAccessRule(), executor: { async place() { throw new Error('must not run'); } }, journal, now: () => 1000, orders: filled });
    await expect(gate2.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once' })).resolves.toMatchObject({ ok: true, duplicate: true, fill: { qty: 0.01, price: 60000 } });

    const resting = new Map([['c1', {
      clientOrderId: 'c1', qty: 0.01, status: 'resting' as const, filledQty: 0, filledNotional: 0, feeNotional: 0, fills: [],
      resting: { resting: true as const, clientOrderId: 'c1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy' as const, type: 'limit' as const, qty: 0.01, price: 60000, filledQty: 0, createdAt: 1 },
      lastSeq: 2,
    }]]);
    const gate3 = createOrderGate({ rule: createFullAccessRule(), executor: { async place() { throw new Error('must not run'); } }, journal, now: () => 1000, orders: resting });
    await expect(gate3.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once' })).resolves.toMatchObject({ ok: true, duplicate: true, order: { clientOrderId: 'c1' } });

    const canceled = new Map([['c1', { clientOrderId: 'c1', qty: 0.01, status: 'canceled' as const, filledQty: 0, filledNotional: 0, feeNotional: 0, fills: [], lastSeq: 2 }]]);
    const gate4 = createOrderGate({ rule: createFullAccessRule(), executor: { async place() { throw new Error('must not run'); } }, journal, now: () => 1000, orders: canceled });
    await expect(gate4.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once' })).resolves.toMatchObject({ ok: false, code: 'order-closed' });
  });

  it('lets a resolved unknown be placed again', async () => {
    const orders = new Map([['c1', { clientOrderId: 'c1', qty: 0.01, status: 'unknown' as const, filledQty: 0, filledNotional: 0, feeNotional: 0, fills: [], lastSeq: 1 }]]);
    const placed: OrderIntent[] = [];
    const gate2 = createOrderGate({
      rule: createFullAccessRule(),
      executor: { async place(value) { placed.push(value); return { clientOrderId: 'c1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy', qty: 0.01, price: 60000, notional: 600, at: 1000 }; } },
      journal, now: () => 1000, orders,
    });
    await expect(gate2.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once' })).resolves.toMatchObject({ ok: false, code: 'order-unknown' });
    expect(gate2.resolveUnknown('c1')).toBe(true);
    expect(gate2.resolveUnknown('c1')).toBe(false);
    await expect(gate2.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once' })).resolves.toMatchObject({ ok: true, duplicate: false });
    expect(placed).toHaveLength(1);
  });

  it('answers resolveUnknown for known and unknown ids', async () => {
    const gate2 = createOrderGate({ rule: createFullAccessRule(), executor: createPaperExecutor({ now: () => 1000 }), journal, now: () => 1000 });
    expect(gate2.resolveUnknown('nope')).toBe(false);
    const placed = await gate2.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once' });
    expect(placed.ok).toBe(true);
    expect(gate2.resolveUnknown('c1')).toBe(false);
  });

  it('lets a journal-resolved order be placed again and blocks a bare intent', async () => {
    const resolvedOrder = new Map([['c1', { clientOrderId: 'c1', qty: 0.01, status: 'resolved' as const, filledQty: 0, filledNotional: 0, feeNotional: 0, fills: [], lastSeq: 3 }]]);
    const executor = createPaperExecutor({ now: () => 1000 });
    const again = createOrderGate({ rule: createFullAccessRule(), executor, journal, now: () => 1000, orders: resolvedOrder });
    await expect(again.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once' })).resolves.toMatchObject({ ok: true, duplicate: false });

    const bare = new Map([['c1', { clientOrderId: 'c1', qty: 0.01, status: 'intent' as const, filledQty: 0, filledNotional: 0, feeNotional: 0, fills: [], lastSeq: 1 }]]);
    const blocked = createOrderGate({ rule: createFullAccessRule(), executor: createPaperExecutor({ now: () => 1000 }), journal, now: () => 1000, orders: bare });
    await expect(blocked.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once' })).resolves.toMatchObject({ ok: false, code: 'order-unknown' });
  });

  it('records a partial acceptance without inventing a fee', async () => {
    const gate2 = createOrderGate({
      rule: createFullAccessRule(),
      executor: {
        async place() {
          return {
            resting: true as const, clientOrderId: 'c1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' },
            side: 'buy' as const, type: 'limit' as const, qty: 0.01, price: 60000,
            filledQty: 0.004, filledNotional: 240, createdAt: 1000,
          };
        },
      },
      journal, now: () => 1000,
    });
    await gate2.place({ config: CONFIG, account: account(), executorSession: executorSession(), intent: intent(), approval: 'allowed-once' });
    const fill = (await journal.read('transactions')).records.find((record) => record.type === 'fill')!;
    expect(fill['fill']).not.toHaveProperty('feeNotional');
  });
});
