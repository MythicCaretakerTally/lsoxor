// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 价格预警 HTTP 面：CRUD、CAS、暂停/恢复。
 */

import { describe, expect, it } from 'vitest';
import type { Domain } from '@deepseek-ai/dsh-storage-domain';
import type { InvestMarketWatch, InvestMarketWatchEvent, InvestMarketWatchSubject } from 'dsh-invest';
import { handleScheduleRoute, type ScheduleRouteRequest, type ScheduleRouteResponse } from '../../src/host/routes.ts';
import { PriceAlertService } from '../../src/host/price-alerts/service.ts';
import type { ScheduleDomain } from '../../src/host/domain.ts';
import { FakeClock, flush } from './fake-clock.ts';
import { FakeDomain } from './fake-domain.ts';

const BASE = Date.parse('2026-12-06T01:00:00.000Z');

interface Res extends ScheduleRouteResponse {
  readonly status: number;
  readonly body: string;
}

function response(): Res {
  const state = { status: 200, body: '' };
  return {
    get status() { return state.status; },
    set statusCode(value: number) { state.status = value; },
    get body() { return state.body; },
    setHeader() {},
    end(body) { state.body = body ?? ''; },
  };
}

function request(method: string, url: string, body?: unknown): ScheduleRouteRequest {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const req: ScheduleRouteRequest = {
    method,
    url,
    socket: { remoteAddress: '127.0.0.1' },
    on(event, listener) {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
      if (event === 'end') {
        queueMicrotask(() => {
          if (body !== undefined) for (const one of listeners.get('data') ?? []) one(JSON.stringify(body));
          for (const one of listeners.get('end') ?? []) one();
        });
      }
      return req;
    },
  };
  return req;
}

function watch(): InvestMarketWatch {
  return {
    async read() { return { bars: [{ time: BASE - 120_000, open: 1, high: 1, low: 1, close: 1 }, { time: BASE - 60_000, open: 1, high: 1, low: 1, close: 99 }], asOf: BASE }; },
    supports(_subject: InvestMarketWatchSubject) { return { ok: true }; },
    subscribe(_subject: InvestMarketWatchSubject, _onEvent: (event: InvestMarketWatchEvent) => void) {
      return { stop() {}, transport: () => 'polling' as const };
    },
  };
}

function make() {
  const clock = new FakeClock(BASE);
  const domain = new FakeDomain();
  const service = new PriceAlertService({
    domain: domain as unknown as Domain<ScheduleDomain>,
    marketWatch: () => watch(),
    delivery: { agents: () => ({ get: () => undefined }), sessions: () => undefined, archived: () => [] },
    now: () => clock.now,
    timers: clock.timersPort,
    randomId: (() => { let next = 0; return () => `id-${String(++next)}`; })(),
    warn: () => {},
  });
  return { clock, service };
}

const base = '/dsh-invest-schedule';
const deps = (service: PriceAlertService) => ({
  service: () => undefined,
  priceAlerts: () => service,
  subscribeChanged: () => () => {},
});

const CREATE = {
  title: 'BTC 上破',
  rule: {
    venue: 'binance',
    ticker: 'BTCUSDT',
    timeframe: '1m',
    direction: 'above',
    level: 100,
    assetClass: 'crypto',
    marketType: 'spot',
    venueLabel: { zh: '币安', en: 'Binance' },
  },
  agentSessionIds: [],
};

describe('价格预警路由', () => {
  it('创建 / 列表 / 详情 / 编辑 / 暂停 / 删除', async () => {
    const { service } = make();
    const created = response();
    await handleScheduleRoute(request('POST', `${base}/alerts`, CREATE), created, deps(service));
    expect(created.status).toBe(201);
    const body = JSON.parse(created.body) as { value: { record: { id: string; updatedAt: string; agentSessionIds?: readonly string[] } } };
    const id = body.value.record.id;
    expect(body.value.record.agentSessionIds).toEqual([]);

    const list = response();
    await handleScheduleRoute(request('GET', `${base}/alerts?status=active`), list, deps(service));
    expect(JSON.parse(list.body)).toMatchObject({ ok: true, value: { alerts: [{ record: { id } }] } });

    const detail = response();
    await handleScheduleRoute(request('GET', `${base}/alerts/${id}`), detail, deps(service));
    expect(JSON.parse(detail.body)).toMatchObject({ ok: true, value: { view: { record: { id } }, hits: [] } });

    const updated = response();
    await handleScheduleRoute(request('PATCH', `${base}/alerts/${id}`, { title: '改名', expectedUpdatedAt: body.value.record.updatedAt }), updated, deps(service));
    expect(updated.status).toBe(200);
    expect(JSON.parse(updated.body)).toMatchObject({ value: { record: { title: '改名' } } });

    const retargeted = response();
    await handleScheduleRoute(request('PATCH', `${base}/alerts/${id}`, {
      agentSessionIds: ['sess-2'],
      expectedUpdatedAt: (JSON.parse(updated.body) as { value: { record: { updatedAt: string } } }).value.record.updatedAt,
    }), retargeted, deps(service));
    expect(retargeted.status).toBe(200);
    expect(JSON.parse(retargeted.body)).toMatchObject({ value: { record: { agentSessionIds: ['sess-2'] } } });

    const before = JSON.parse(retargeted.body) as { value: { record: { updatedAt: string } } };
    const paused = response();
    await handleScheduleRoute(request('POST', `${base}/alerts/${id}/pause`, { expectedUpdatedAt: before.value.record.updatedAt }), paused, deps(service));
    expect(JSON.parse(paused.body)).toMatchObject({ value: { record: { enabled: false } } });

    const removed = response();
    await handleScheduleRoute(request('DELETE', `${base}/alerts/${id}`), removed, deps(service));
    expect(removed.status).toBe(200);
    expect(JSON.parse(removed.body)).toEqual({ ok: true, value: { deleted: true } });
    service.dispose();
  });

  it('坏参数 400；并发编辑 409；未知 id 404', async () => {
    const { service } = make();
    const bad = response();
    await handleScheduleRoute(request('POST', `${base}/alerts`, { title: 'x' }), bad, deps(service));
    expect(bad.status).toBe(400);

    const created = response();
    await handleScheduleRoute(request('POST', `${base}/alerts`, CREATE), created, deps(service));
    const id = (JSON.parse(created.body) as { value: { record: { id: string } } }).value.record.id;
    const stale = response();
    await handleScheduleRoute(request('PATCH', `${base}/alerts/${id}`, { title: 'x', expectedUpdatedAt: '2026-01-01T00:00:00.000Z' }), stale, deps(service));
    expect(stale.status).toBe(409);

    const missing = response();
    await handleScheduleRoute(request('GET', `${base}/alerts/nope`), missing, deps(service));
    expect(missing.status).toBe(404);
    service.dispose();
    await flush();
  });
});
