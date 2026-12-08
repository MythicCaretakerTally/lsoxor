/**
 * 价格预警：播种、穿线、bar-close timer、暂停/编辑、退避与投递。
 */

import { describe, expect, it, vi, type Mock } from 'vitest';
import type { Domain } from '@deepseek-ai/dsh-storage-domain';
import type { InvestMarketWatch, InvestMarketWatchBar, InvestMarketWatchEvent, InvestMarketWatchSubject, InvestOutboxService, MarketWatchSupport } from 'dsh-invest';
import { PriceAlertService } from '../../src/host/price-alerts/service.ts';
import type { ScheduleDomain } from '../../src/host/domain.ts';
import type { CreatePriceAlertInput } from '../../src/shared/price-alert.ts';
import type { SessionDeliveryDeps } from '../../src/host/session-delivery.ts';
import { FakeClock, flush } from './fake-clock.ts';
import { FakeDomain } from './fake-domain.ts';

const BASE = Date.parse('2026-12-06T01:00:00.000Z');
const MINUTE = 60_000;

interface FakeWatch extends InvestMarketWatch {
  readonly emit: (event: InvestMarketWatchEvent) => void;
  readonly stop: Mock<() => void>;
  readonly subscribe: Mock<InvestMarketWatch['subscribe']>;
  readonly read: Mock<InvestMarketWatch['read']>;
  readonly support: MarketWatchSupport;
  setSeed(bars: readonly InvestMarketWatchBar[]): void;
}

function watchOf(options: { seed?: readonly InvestMarketWatchBar[]; support?: MarketWatchSupport; readError?: Error } = {}): FakeWatch {
  let seed = options.seed ?? [];
  let emit: ((event: InvestMarketWatchEvent) => void) | undefined;
  const stop = vi.fn();
  const read = vi.fn(async () => {
    if (options.readError !== undefined) throw options.readError;
    return { bars: seed, asOf: BASE };
  });
  const subscribe = vi.fn((_subject: InvestMarketWatchSubject, onEvent: (event: InvestMarketWatchEvent) => void) => {
    emit = onEvent;
    return { stop, transport: () => 'polling' as const };
  });
  return {
    stop,
    subscribe,
    read,
    support: options.support ?? { ok: true },
    setSeed(bars: readonly InvestMarketWatchBar[]) { seed = bars; },
    emit(event: InvestMarketWatchEvent) { emit?.(event); },
    supports() { return options.support ?? { ok: true }; },
  } as unknown as FakeWatch;
}

function input(overrides: Partial<CreatePriceAlertInput> = {}): CreatePriceAlertInput {
  return {
    title: 'BTC 上破',
    rule: { venue: 'binance', ticker: 'BTCUSDT', timeframe: '1m', direction: 'above', level: 100 },
    agentSessionIds: [],
    ...overrides,
  };
}

function make(options: {
  readonly now?: number;
  readonly seed?: readonly InvestMarketWatchBar[];
  readonly support?: MarketWatchSupport;
  readonly readError?: Error;
  readonly live?: readonly string[];
  readonly archived?: readonly string[];
  readonly outbox?: InvestOutboxService;
} = {}) {
  const clock = new FakeClock(options.now ?? BASE);
  const domain = new FakeDomain();
  const watch = watchOf(options);
  const messages: Array<{ readonly agentSessionId: string; readonly message: unknown }> = [];
  const agents = new Map<string, { status: 'idle'; session: { id: string }; followup(input: unknown): void }>();
  for (const id of options.live ?? []) {
    agents.set(id, {
      status: 'idle',
      session: { id },
      followup(message) { messages.push({ agentSessionId: id, message }); },
    });
  }
  const archived = new Set(options.archived ?? []);
  const delivery: SessionDeliveryDeps = {
    agents: () => ({ get: (id: string) => agents.get(id), list: () => [...agents.values()] }),
    sessions: () => ({ flush: async () => true }),
    archived: () => [...archived],
    newId: (() => { let next = 0; return () => `msg-${String(++next)}`; })(),
  };
  const service = new PriceAlertService({
    domain: domain as unknown as Domain<ScheduleDomain>,
    marketWatch: () => watch,
    delivery,
    now: () => clock.now,
    timers: clock.timersPort,
    randomId: (() => { let next = 0; return () => `id-${String(++next)}`; })(),
    warn: () => {},
    ...(options.outbox === undefined ? {} : { outbox: () => options.outbox }),
  });
  return { clock, domain, watch, service, messages };
}

function bar(time: number, close: number): InvestMarketWatchBar {
  return { time, open: close, high: close, low: close, close };
}

function eventOf(subject: InvestMarketWatchSubject, barValue: InvestMarketWatchBar, closed = false): InvestMarketWatchEvent {
  return { subject, bar: barValue, closed, transport: 'polling' };
}

describe('PriceAlertService', () => {
  it('周期输入接受 N+单位与 Vela 写法，创建/编辑都落成规范写法', async () => {
    const { service } = make();
    const created = await service.create({
      ...input(),
      rule: { ...input().rule, timeframe: '60' as never },
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.value.record.rule.timeframe).toBe('1h');

    const updated = await service.update(created.value.record.id, {
      rule: { ...input().rule, timeframe: '5' as never },
    });
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.value.record.rule.timeframe).toBe('5m');

    const bad = await service.create({
      ...input(),
      rule: { ...input().rule, timeframe: 'D' as never },
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.code).toBe('invalid-input');
    service.dispose();
  });

  it('read 播种，进行中 bar 到点后穿线写 hit', async () => {
    const { clock, service, watch, domain } = make({
      seed: [bar(BASE - 2 * MINUTE, 98), bar(BASE - MINUTE, 99)],
    });
    const created = await service.create(input());
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const id = created.value.record.id;
    expect(watch.subscribe).toHaveBeenCalledTimes(1);
    expect(created.value.status).toMatchObject({ state: 'active', lastBarAt: '2026-12-06T00:59:00.000Z', lastClose: 99 });

    watch.emit(eventOf(created.value.record.rule as never, bar(BASE, 101)));
    expect(service.view(id)?.hits).toHaveLength(0);
    clock.advance(MINUTE);
    await flush();
    const detail = service.view(id);
    expect(detail?.hits).toHaveLength(1);
    expect(detail?.hits[0]).toMatchObject({ price: 101, level: 100, direction: 'above', deliveries: [] });
    expect(domain.tables.price_hits.get(detail!.hits[0]!.id)).toBeDefined();
    service.dispose();
  });

  it('命中同时写一条 outbox 消息', async () => {
    const pushes: unknown[] = [];
    const outbox = {
      push(input: unknown) {
        pushes.push(input);
        return { id: 'ob-1', kind: 'price-alert', severity: 'warning', title: 'x', at: new Date(BASE).toISOString() };
      },
    } as unknown as InvestOutboxService;
    const { clock, service, watch } = make({
      seed: [bar(BASE - 2 * MINUTE, 98), bar(BASE - MINUTE, 99)],
      outbox,
    });
    const created = await service.create(input());
    if (!created.ok) throw new Error('create failed');
    watch.emit(eventOf(created.value.record.rule as never, bar(BASE, 101)));
    clock.advance(MINUTE);
    await flush();
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({
      kind: 'price-alert',
      severity: 'warning',
      title: 'BTCUSDT 上穿 100',
      body: expect.stringContaining('1m 收盘 101'),
      refs: { venue: 'binance', ticker: 'BTCUSDT', alertId: created.value.record.id },
    });
    service.dispose();
  });

  it('首轮历史帧（time <= seed）被忽略', async () => {
    const { service, watch } = make({ seed: [bar(BASE - 2 * MINUTE, 98), bar(BASE - MINUTE, 99)] });
    const created = await service.create(input());
    if (!created.ok) throw new Error('create failed');
    watch.emit(eventOf(created.value.record.rule as never, bar(BASE - 2 * MINUTE, 101), true));
    expect(service.view(created.value.record.id)?.hits).toHaveLength(0);
    service.dispose();
  });

  it('没有已收盘播种 bar：error + 退避且不订阅', async () => {
    const { service, watch } = make({ seed: [bar(BASE, 99)] });
    const created = await service.create(input());
    if (!created.ok) throw new Error('create failed');
    expect(created.value.status.state).toBe('error');
    expect(created.value.status.attempts).toBe(1);
    expect(watch.subscribe).not.toHaveBeenCalled();
    service.dispose();
  });

  it('暂停停订阅；编辑暂停的预警不会偷偷恢复', async () => {
    const { service, watch } = make({ seed: [bar(BASE - 2 * MINUTE, 98), bar(BASE - MINUTE, 99)] });
    const created = await service.create(input());
    if (!created.ok) throw new Error('create failed');
    const id = created.value.record.id;
    const paused = await service.pause(id, created.value.record.updatedAt);
    expect(paused.ok).toBe(true);
    expect(watch.stop).toHaveBeenCalledTimes(1);
    const before = watch.subscribe.mock.calls.length;

    const updated = await service.update(id, { title: '改名' });
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.value.record.enabled).toBe(false);
    expect(watch.subscribe.mock.calls.length).toBe(before);
    service.dispose();
  });

  it('closed:true 直接判定，同 bar 不重复写', async () => {
    const { service, watch } = make({ seed: [bar(BASE - 2 * MINUTE, 98), bar(BASE - MINUTE, 99)] });
    const created = await service.create(input());
    if (!created.ok) throw new Error('create failed');
    const rule = created.value.record.rule;
    watch.emit(eventOf(rule as never, bar(BASE, 101), true));
    await flush();
    watch.emit(eventOf(rule as never, bar(BASE, 101), true));
    await flush();
    expect(service.view(created.value.record.id)?.hits).toHaveLength(1);
    service.dispose();
  });

  it('命中直接投给在线会话；离线/归档只跳过', async () => {
    const { service, watch, messages } = make({
      seed: [bar(BASE - 2 * MINUTE, 98), bar(BASE - MINUTE, 99)],
      live: ['sess-1', 'sess-2'],
      archived: ['sess-archived'],
    });
    const created = await service.create(input({
      agentSessionIds: ['sess-1', 'sess-2', 'sess-offline', 'sess-archived'],
    }));
    if (!created.ok) throw new Error('create failed');
    watch.emit(eventOf(created.value.record.rule as never, bar(BASE + MINUTE, 101), true));
    await flush();
    expect(service.view(created.value.record.id)?.hits[0]?.deliveries).toMatchObject([
      { agentSessionId: 'sess-1', status: 'delivered' },
      { agentSessionId: 'sess-2', status: 'delivered' },
      { agentSessionId: 'sess-offline', status: 'skipped', reason: 'offline' },
      { agentSessionId: 'sess-archived', status: 'skipped', reason: 'archived' },
    ]);
    expect(messages.map((one) => one.agentSessionId)).toEqual(['sess-1', 'sess-2']);
    service.dispose();
  });

  it('删除预警连同 hits 删除', async () => {
    const { service, watch, domain } = make({ seed: [bar(BASE - 2 * MINUTE, 98), bar(BASE - MINUTE, 99)] });
    const created = await service.create(input());
    if (!created.ok) throw new Error('create failed');
    watch.emit(eventOf(created.value.record.rule as never, bar(BASE + MINUTE, 101), true));
    await flush();
    const id = created.value.record.id;
    expect(service.view(id)?.hits).toHaveLength(1);
    const removed = await service.remove(id);
    expect(removed.ok).toBe(true);
    expect(domain.tables.alerts.get(id)).toBeUndefined();
    expect([...domain.tables.price_hits.keys()]).toEqual([]);
    service.dispose();
  });
});
