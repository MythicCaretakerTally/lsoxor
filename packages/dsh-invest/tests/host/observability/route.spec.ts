// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `/telemetry` 与 `/health.observability` 的 HTTP 契约。
 *
 * 只断言可观察的响应:门、方法、状态码、条数上限与关键字段。快照内容本身由
 * `tests/host/observability/index.spec.ts` 覆盖。
 * @module tests/host/observability/route
 */

import { describe, expect, test } from 'vitest';
import { createInvestHandler } from '../../../src/index.ts';
import { DEFAULT_PREFS } from '../../../src/shared/prefs.ts';
import type { ObservabilityStatus, TelemetrySnapshot } from '../../../src/shared/observability.ts';

/** 响应替身。 */
function makeRes(): { statusCode: number; headers: Record<string, string>; body: string; setHeader(name: string, value: string): void; end(body?: string): void } {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name] = value; },
    end(body) { this.body = body ?? ''; },
  };
}

/** 请求一次。 */
function call(
  handler: ReturnType<typeof createInvestHandler>,
  options: { method?: string; url?: string; address?: string } = {},
): { status: number; json: Record<string, unknown> | null; headers: Record<string, string> } {
  const res = makeRes();
  handler(
    {
      method: options.method ?? 'GET',
      url: options.url ?? '/telemetry',
      socket: { remoteAddress: options.address ?? '127.0.0.1' },
    } as never,
    res as never,
  );
  let json: Record<string, unknown> | null = null;
  try { json = JSON.parse(res.body) as Record<string, unknown>; } catch { json = null; }
  return { status: res.statusCode, json, headers: res.headers };
}

/** 一份最小快照。 */
function snapshot(limit: number): TelemetrySnapshot & { limit: number } {
  return {
    now: 1,
    records: [],
    events: [],
    counters: { byLevel: {}, byName: {}, byEvent: {}, dropped: 0, writeErrors: 0, otlpFailures: 0 },
    files: { logs: null, events: null },
    capture: 'ready',
    otlp: 'off',
    limit,
  };
}

const STATUS: ObservabilityStatus = {
  logLevel: 'info',
  telemetry: 'local',
  collecting: true,
  capture: 'unavailable',
  logFile: null,
  eventFile: null,
  writeErrors: 0,
  otlp: 'off',
};

describe('/telemetry', () => {
  test('没有观测层的部署回 503,不假装有一份空账本', () => {
    const result = call(createInvestHandler(DEFAULT_PREFS));
    expect(result.status).toBe(503);
  });

  test('有观测层时回 200,limit 被夹到 1..500', () => {
    const handler = createInvestHandler(DEFAULT_PREFS, undefined, {
      telemetry: (limit) => snapshot(limit),
    });
    expect(call(handler, { url: '/telemetry' }).json?.['limit']).toBe(200);
    expect(call(handler, { url: '/telemetry?limit=9999' }).json?.['limit']).toBe(500);
    expect(call(handler, { url: '/telemetry?limit=0' }).json?.['limit']).toBe(1);
    expect(call(handler, { url: '/telemetry?limit=abc' }).json?.['limit']).toBe(200);
  });

  test('非 loopback 403、POST 405、HEAD 200 且禁缓存', () => {
    const handler = createInvestHandler(DEFAULT_PREFS, undefined, {
      telemetry: (limit) => snapshot(limit),
    });
    expect(call(handler, { address: '10.0.0.5' }).status).toBe(403);
    expect(call(handler, { method: 'POST' }).status).toBe(405);
    const head = call(handler, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers['cache-control']).toBe('no-store');
  });
});

describe('/health.observability', () => {
  test('有观测层时回显开关与落盘路径', () => {
    const handler = createInvestHandler(DEFAULT_PREFS, undefined, {
      observability: () => ({ ...STATUS, capture: 'ready', logFile: '/tmp/host.jsonl' }),
    });
    const body = call(handler, { url: '/health' }).json;
    expect(body?.['observability']).toMatchObject({
      logLevel: 'info',
      telemetry: 'local',
      collecting: true,
      capture: 'ready',
      logFile: '/tmp/host.jsonl',
    });
  });

  test('没有观测层时该段缺席(而不是假报一份 off)', () => {
    const body = call(createInvestHandler(DEFAULT_PREFS), { url: '/health' }).json;
    expect(body?.['observability']).toBeUndefined();
  });
});
