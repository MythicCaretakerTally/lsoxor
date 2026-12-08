// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/** 价格预警 store：首读一次，之后只合并 mux 推送。 */

import { describe, expect, it, vi } from 'vitest';
import type { InvestAlertsApi } from 'dsh-invest/client/service';
import type { PriceAlertApi } from '../../src/client/price-alert-api.ts';
import { PriceAlertStore } from '../../src/client/price-alert-store.ts';
import type { PriceAlertView, PriceHit } from '../../src/shared/price-alert.ts';

const VIEW: PriceAlertView = {
  record: {
    id: 'alert-1',
    title: 'BTC 上破',
    rule: { venue: 'binance', ticker: 'BTCUSDT', timeframe: '1m', direction: 'above', level: 100 },
    delivery: 'inbox',
    enabled: true,
    createdAt: '2026-12-06T01:00:00.000Z',
    updatedAt: '2026-12-06T01:00:00.000Z',
  },
  status: { alertId: 'alert-1', state: 'active', lastBarAt: '2026-12-06T01:01:00.000Z', lastClose: 101, attempts: 0 },
};

const HIT: PriceHit = {
  id: 'hit-1',
  alertId: 'alert-1',
  occurrenceKey: 'alert-1:1',
  barAt: '2026-12-06T01:01:00.000Z',
  price: 101,
  level: 100,
  direction: 'above',
  timeframe: '1m',
  delivery: 'inbox',
  createdAt: '2026-12-06T01:01:00.000Z',
};

function apiOf() {
  const list = vi.fn(async () => ({ ok: true as const, value: { alerts: [VIEW] } }));
  return {
    list,
    api: {
      list,
    } as unknown as PriceAlertApi,
  };
}

function alertsOf() {
  let fire: ((event: unknown) => void) | undefined;
  const alerts: InvestAlertsApi = {
    subscribe(_key, handlers) {
      fire = (event) => { handlers.onAlert(event as never); };
      return () => { fire = undefined; };
    },
  };
  return { alerts, fire: (event: unknown) => { fire?.(event); } };
}

describe('PriceAlertStore', () => {
  it('start 只读一次，没有定时器', async () => {
    vi.useFakeTimers();
    const { api, list } = apiOf();
    const store = new PriceAlertStore(api);
    store.start();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(list).toHaveBeenCalledTimes(1);
    store.dispose();
    vi.useRealTimers();
  });

  it('推送直接合并视图/状态/命中，不再发 HTTP', async () => {
    const { api, list } = apiOf();
    const store = new PriceAlertStore(api);
    await store.refresh();
    expect(list).toHaveBeenCalledTimes(1);

    const { alerts, fire } = alertsOf();
    const disconnect = store.connect(alerts);

    fire({ type: 'status', alertId: 'alert-1', at: 't', payload: { ...VIEW.status, lastClose: 102 } });
    expect(store.getSnapshot().alerts[0]?.status.lastClose).toBe(102);

    fire({ type: 'hit', alertId: 'alert-1', at: 't', payload: { hit: HIT } });
    expect(store.getSnapshot().alerts[0]?.lastEvent?.id).toBe('hit-1');

    fire({ type: 'changed', alertId: 'alert-1', at: 't', payload: { view: { ...VIEW, record: { ...VIEW.record, title: '改过' } } } });
    expect(store.getSnapshot().alerts[0]?.record.title).toBe('改过');

    fire({ type: 'changed', alertId: 'alert-1', at: 't', payload: { deleted: true } });
    expect(store.getSnapshot().alerts).toEqual([]);
    expect(list).toHaveBeenCalledTimes(1);

    disconnect();
    fire({ type: 'status', alertId: 'alert-1', at: 't', payload: VIEW.status });
    expect(store.getSnapshot().alerts).toEqual([]);
    store.dispose();
  });

  it('端口晚到：先返回 undefined，之后自动接上', async () => {
    vi.useFakeTimers();
    const { api } = apiOf();
    const store = new PriceAlertStore(api);
    await store.refresh();
    let attempts = 0;
    let fire: ((event: unknown) => void) | undefined;
    const alerts: InvestAlertsApi = {
      subscribe(_key, handlers) {
        attempts += 1;
        if (attempts === 1) return undefined;
        fire = (event) => { handlers.onAlert(event as never); };
        return () => { fire = undefined; };
      },
    };
    store.connect(alerts);
    expect(attempts).toBe(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(attempts).toBe(2);
    fire?.({ type: 'status', alertId: 'alert-1', at: 't', payload: { ...VIEW.status, lastClose: 103 } });
    expect(store.getSnapshot().alerts[0]?.status.lastClose).toBe(103);
    store.dispose();
    vi.useRealTimers();
  });
});
