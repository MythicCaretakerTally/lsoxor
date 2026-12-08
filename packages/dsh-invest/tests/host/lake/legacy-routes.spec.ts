// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 只读湖实例对旧写接口的回答：一律 409，不动盘。
 *
 * @module tests/host/lake/legacy-routes
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bar, type DataKind } from '../../../src/host/lake/types.ts';
import { createLakeRuntime } from '../../../src/host/lake/index.ts';
import type { FetchJson } from '../../../src/host/feed/index.ts';
import { acquireWriterLock } from '../../../src/host/lake/lock.ts';
import { readIntents } from '../../../src/host/lake/intents.ts';
import { ALWAYS_OPEN_CALENDAR } from '../../../src/shared/lake/driver.ts';

const NOW = Date.UTC(2026, 10, 5, 2, 0, 0);
const DAY = 86_400_000;
const http: FetchJson = async () => ({ status: 200, body: { symbols: [] } });

let root = '';
afterEach(async () => {
  if (root !== '') await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  root = '';
});

async function freshRoot(): Promise<string> {
  root = await mkdtemp(join(tmpdir(), 'lake-migrate-'));
  return root;
}

describe('lake legacy routes under read-only', () => {
  it('旧写接口一律 409 lake-read-only', async () => {
    const at = await freshRoot();
    const held = await acquireWriterLock(at);
    expect(held).toBeDefined();
    const runtime = createLakeRuntime({ root: at, http, warn: () => {}, drivers: [fakeDriver()], now: () => NOW });
    await runtime.start();

    const cases: readonly [string, string][] = [
      ['PUT', '/lake/subscriptions'],
      ['POST', '/lake/backfill'],
      ['POST', '/lake/backfill/cancel'],
      ['POST', '/lake/pause'],
      ['POST', '/lake/resume'],
      ['POST', '/lake/rebuild-cache'],
    ];
    for (const [method, route] of cases) {
      const res = fakeRes();
      await runtime.handle(fakeReq(method, route, JSON.stringify({
        series: [{ venue: 'fake', marketType: 'spot', symbol: 'AAA', kind: 'trade', tf: '5m' }], from: NOW - DAY, id: 1, venue: 'fake',
      })), res as never, route);
      expect(res.statusCode, `${method} ${route}`).toBe(409);
      expect(JSON.parse(res.body).code).toBe('lake-read-only');
    }
    expect((await readIntents(at)).intents).toHaveLength(0);

    await runtime.stop();
    await held?.release();
  });

  it('/backfill 仍返回 202 并落成 latest Intent', async () => {
    const at = await freshRoot();
    const runtime = createLakeRuntime({ root: at, http, warn: () => {}, drivers: [fakeDriver()], now: () => NOW });
    await runtime.start();

    const res = fakeRes();
    const handled = await runtime.handle(fakeReq('POST', '/lake/backfill', JSON.stringify({
      series: [{ venue: 'fake', marketType: 'spot', symbol: 'AAA', kind: 'trade', tf: '5m' }], from: NOW - DAY, to: NOW,
    })), res as never, '/lake/backfill');
    expect(handled).toBe(true);
    expect(res.statusCode).toBe(202);
    const body = JSON.parse(res.body);
    expect(typeof body.intentId).toBe('string');
    const intents = (await readIntents(at)).intents;
    expect(intents).toHaveLength(1);
    expect(intents[0]!.target).toEqual({ kind: 'latest', from: NOW - DAY });
    expect(intents[0]!.selector).toMatchObject({ kind: 'list', symbols: ['AAA'], frozen: true });

    await runtime.stop();
  });
});

/** 只够跑通调度面：一个标的、一根 bar。 */
function fakeDriver() {
  const driver = {
    id: 'fake', marketTypes: ['spot'], kinds: ['trade' as DataKind],
    calendar: ALWAYS_OPEN_CALENDAR,
    limits: { weightPerMinute: 100, cost: () => 1 },
    listInstruments: async () => [{
      schemaVersion: 1 as const, venue: 'fake', marketType: 'spot',
      symbol: 'AAA', status: 'TRADING', listings: [{ validFrom: 0 }],
    }],
    fetchBars: async () => ({ records: [bar(NOW - DAY, 1, 1, 1, 1)] }),
    classifyError: () => ({ kind: 'fatal' as const }),
  };
  return { id: driver.id, marketTypes: driver.marketTypes, kinds: driver.kinds, bars: driver };
}

function fakeRes(): { statusCode: number; body: string; setHeader(): void; end(body?: string): void } {
  const res = {
    statusCode: 0, body: '',
    setHeader() {},
    end(body?: string) { res.body = body ?? ''; },
  };
  return res;
}

function fakeReq(method: string, url: string, body?: string): never {
  const listeners: Record<string, ((chunk?: unknown) => void)[]> = { data: [], end: [], error: [] };
  const value = {
    method,
    url,
    on(event: 'data' | 'end' | 'error', fn: (chunk?: unknown) => void) { (listeners[event] ??= []).push(fn); },
  };
  queueMicrotask(() => {
    if (body !== undefined) for (const fn of listeners.data ?? []) fn(body);
    for (const fn of listeners.end ?? []) fn();
  });
  return value as never;
}
