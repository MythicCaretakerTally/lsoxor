// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 价格预警动作：me.schedule.price-alert.* 的 CRUD 与错误码。
 */

import { describe, expect, it } from 'vitest';
import type { ActionRegistry, InvestAction } from 'dsh-invest';
import type { Domain } from '@deepseek-ai/dsh-storage-domain';
import type { InvestMarketWatch } from 'dsh-invest';
import { PriceAlertService } from '../../src/host/price-alerts/service.ts';
import { registerPriceAlertActions } from '../../src/host/price-alert-actions.ts';
import type { ScheduleDomain } from '../../src/host/domain.ts';
import { FakeClock } from './fake-clock.ts';
import { FakeDomain } from './fake-domain.ts';

const BASE = Date.parse('2026-12-06T01:00:00.000Z');

function watch(): InvestMarketWatch {
  return {
    async read() {
      return {
        bars: [
          { time: BASE - 120_000, open: 1, high: 1, low: 1, close: 1 },
          { time: BASE - 60_000, open: 1, high: 1, low: 1, close: 99 },
        ],
        asOf: BASE,
      };
    },
    supports() { return { ok: true }; },
    subscribe() { return { stop() {}, transport: () => 'polling' as const }; },
  };
}

function setup() {
  const clock = new FakeClock(BASE);
  const service = new PriceAlertService({
    domain: new FakeDomain() as unknown as Domain<ScheduleDomain>,
    marketWatch: () => watch(),
    delivery: {
      agents: () => ({ get: () => undefined }),
      sessions: () => undefined,
      archived: () => [],
    },
    now: () => clock.now,
    timers: clock.timersPort,
    randomId: (() => { let next = 0; return () => `id-${String(++next)}`; })(),
    warn: () => {},
  });
  const actions = new Map<string, InvestAction>();
  const registry = {
    register(action: InvestAction) { actions.set(action.name, action); return () => { actions.delete(action.name); }; },
  } as unknown as ActionRegistry;
  const dispose = registerPriceAlertActions(registry, service);
  return { service, actions, dispose };
}

const RULE = {
  venue: 'binance',
  ticker: 'BTCUSDT',
  timeframe: '1m',
  direction: 'above',
  level: 100,
  assetClass: 'crypto',
  marketType: 'spot',
  venueLabel: { zh: '币安', en: 'Binance' },
};

describe('me.schedule.price-alert.*', () => {
  it('创建 / 列表 / 详情 / 暂停 / 恢复 / 删除', async () => {
    const { service, actions, dispose } = setup();
    const created = await actions.get('me.schedule.price-alert.create')?.run(
      { title: 'BTC 上破', rule: RULE },
      { sessionId: 'sess-1' },
    ) as { record: { id: string; enabled: boolean; agentSessionIds?: readonly string[]; rule: { assetClass?: string; marketType?: string; venueLabel?: { zh: string; en: string } } } };
    expect(created.record.enabled).toBe(true);
    expect(created.record.agentSessionIds).toEqual(['sess-1']);
    expect(created.record.rule).toMatchObject({ assetClass: 'crypto', marketType: 'spot', venueLabel: { zh: '币安', en: 'Binance' } });

    const list = await actions.get('me.schedule.price-alert.list')?.run({ status: 'active' }) as { alerts: Array<{ record: { id: string } }> };
    expect(list.alerts.map((one) => one.record.id)).toContain(created.record.id);

    const detail = await actions.get('me.schedule.price-alert.lastEvent')?.run({ id: created.record.id }) as { hits: unknown[] };
    expect(detail.hits).toEqual([]);

    const paused = await actions.get('me.schedule.price-alert.pause')?.run({ id: created.record.id }) as { record: { enabled: boolean } };
    expect(paused.record.enabled).toBe(false);
    const resumed = await actions.get('me.schedule.price-alert.resume')?.run({ id: created.record.id }) as { record: { enabled: boolean } };
    expect(resumed.record.enabled).toBe(true);

    const retargeted = await actions.get('me.schedule.price-alert.update')?.run({
      id: created.record.id, agentSessionIds: ['sess-2', 'sess-3'],
    }) as { record: { agentSessionIds?: readonly string[] } };
    expect(retargeted.record.agentSessionIds).toEqual(['sess-2', 'sess-3']);

    const cleared = await actions.get('me.schedule.price-alert.update')?.run({
      id: created.record.id, agentSessionIds: [],
    }) as { record: { agentSessionIds?: readonly string[] } };
    expect(cleared.record.agentSessionIds).toEqual([]);

    const removed = await actions.get('me.schedule.price-alert.remove')?.run({ id: created.record.id }) as { deleted: boolean };
    expect(removed.deleted).toBe(true);
    dispose();
    service.dispose();
  });

  it('坏参数 / 未知 id 折成 bad-args', async () => {
    const { service, actions, dispose } = setup();
    await expect(actions.get('me.schedule.price-alert.create')?.run({ title: 'x' })).rejects.toMatchObject({ code: 'bad-args' });
    await expect(actions.get('me.schedule.price-alert.update')?.run({ id: 'nope', title: 'x' })).rejects.toMatchObject({ code: 'bad-args' });
    dispose();
    service.dispose();
  });
});
