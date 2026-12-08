// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/** 价格预警 -> investAlertStream：changed/status/hit 的发布点。 */

import { describe, expect, it } from 'vitest';
import type { Domain } from '@deepseek-ai/dsh-storage-domain';
import type { InvestAlertEvent, InvestMarketWatch, InvestMarketWatchEvent } from 'dsh-invest';
import { createInvestAlertStream } from 'dsh-invest';
import { PriceAlertService } from '../../src/host/price-alerts/service.ts';
import type { ScheduleDomain } from '../../src/host/domain.ts';
import type { CreatePriceAlertInput } from '../../src/shared/price-alert.ts';
import { FakeClock, flush } from './fake-clock.ts';
import { FakeDomain } from './fake-domain.ts';

const BASE = Date.parse('2026-12-06T01:00:00.000Z');

function watch(): InvestMarketWatch {
  return {
    async read() {
      return { bars: [
        { time: BASE - 120_000, open: 1, high: 1, low: 1, close: 98 },
        { time: BASE - 60_000, open: 1, high: 1, low: 1, close: 99 },
      ], asOf: BASE };
    },
    supports() { return { ok: true }; },
    subscribe(_subject, onEvent) {
      // 由测试手动触发：把 onEvent 挂到全局，服务 create 后调用。
      (globalThis as { __emitAlert?: (event: InvestMarketWatchEvent) => void }).__emitAlert = onEvent;
      return { stop() {}, transport: () => 'polling' as const };
    },
  };
}

function input(): CreatePriceAlertInput {
  return {
    title: 'BTC 上破',
    rule: { venue: 'binance', ticker: 'BTCUSDT', timeframe: '1m', direction: 'above', level: 100 },
    agentSessionIds: [],
  };
}

describe('price alert event publish', () => {
  it('create 发 changed/status；穿线发 hit；pause 发 changed', async () => {
    const clock = new FakeClock(BASE);
    const stream = createInvestAlertStream();
    const events: InvestAlertEvent[] = [];
    stream.subscribe({}, (event) => { events.push(event); });
    const service = new PriceAlertService({
      domain: new FakeDomain() as unknown as Domain<ScheduleDomain>,
      marketWatch: () => watch(),
      delivery: { agents: () => ({ get: () => undefined }), sessions: () => undefined, archived: () => [] },
      now: () => clock.now,
      timers: clock.timersPort,
      randomId: (() => { let next = 0; return () => `id-${String(++next)}`; })(),
      warn: () => {},
      alertStream: () => stream,
    });
    const created = await service.create(input());
    if (!created.ok) throw new Error('create failed');
    const id = created.value.record.id;
    const createdChange = events.find((event) => event.type === 'changed');
    expect(createdChange?.payload).toMatchObject({ reason: 'created', view: { record: { id } } });
    expect(events.map((event) => event.type)).toContain('status');

    const emit = (globalThis as { __emitAlert?: (event: InvestMarketWatchEvent) => void }).__emitAlert;
    emit?.({
      subject: created.value.record.rule,
      bar: { time: BASE, open: 1, high: 1, low: 1, close: 101 },
      closed: true,
      transport: 'polling',
    });
    await flush();
    const hit = events.find((event) => event.type === 'hit');
    expect(hit).toMatchObject({ alertId: id, payload: { title: 'BTC 上破' } });
    const barStatus = events.filter((event) => event.type === 'status').at(-1);
    expect(barStatus?.payload).toMatchObject({ lastClose: 101 });

    const paused = await service.pause(id, created.value.record.updatedAt);
    expect(paused.ok).toBe(true);
    const pausedChange = events.find((event) => event.type === 'changed' && (event.payload as { reason?: string }).reason === 'paused');
    expect(pausedChange?.payload).toMatchObject({ view: { record: { id, enabled: false } } });
    service.dispose();
  });
});
