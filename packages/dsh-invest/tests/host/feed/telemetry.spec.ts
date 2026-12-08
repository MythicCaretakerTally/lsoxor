// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 出站请求的遥测事实。
 *
 * 只钉一条:每个请求都发一个 `feed.request`,字段是低基数标量(host/route/ok/bytes),
 * 且上游失败时也要发 —— 否则「为什么一直没数据」在遥测里会变成空白。
 * @module tests/host/feed/telemetry
 */

import { describe, expect, test } from 'vitest';
import { createFetchJson } from '../../../src/host/feed/index.ts';

describe('feed.request 遥测', () => {
  test('成功请求发一条带 host/route/ok/bytes 的事件', async () => {
    const events: Array<[string, Record<string, unknown>]> = [];
    const fetchJson = createFetchJson(
      async () => new Response('{"ok":true}', { status: 200 }),
      1000,
      { telemetry: (name, fields) => { events.push([name, fields]); } },
    );
    const result = await fetchJson('https://api.example.com/v1/klines?symbol=BTCUSDT');
    expect(result.status).toBe(200);
    expect(events).toHaveLength(1);
    expect(events[0]?.[0]).toBe('feed.request');
    expect(events[0]?.[1]).toMatchObject({
      host: 'api.example.com',
      route: 'GET /v1/klines',
      ok: true,
      bytes: 11,
    });
  });

  test('非 2xx 也发一条,ok=false', async () => {
    const events: Array<[string, Record<string, unknown>]> = [];
    const fetchJson = createFetchJson(
      async () => new Response('nope', { status: 500 }),
      1000,
      { telemetry: (name, fields) => { events.push([name, fields]); } },
    );
    await fetchJson('https://api.example.com/v1/klines');
    expect(events[0]?.[1]).toMatchObject({ ok: false });
  });
});
