// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 动作读面的浏览器客户端：URL 拼装、limit、HTTP/形状错误折成可读结果。
 * @module tests/client/action-catalog
 */
import { describe, expect, test } from 'vitest';
import { fetchActionCatalog, fetchActionTraces } from '../../src/client/action-catalog.ts';

const catalog = {
  ok: true, apiVersion: 1, generatedAt: 1,
  host: { version: '1', build: 'b' },
  client: { connected: true, paths: ['chart'], path: 'chart' },
  actions: [],
};
const traces = { ok: true, apiVersion: 1, since: 9, traces: [], total: 0 };

describe('action catalog client', () => {
  test('catalog URL carries the session id only when present', async () => {
    const urls: string[] = [];
    const fetchImpl = async (url: string) => { urls.push(url); return { ok: true, status: 200, json: async () => catalog }; };
    expect(await fetchActionCatalog(fetchImpl, 's 1')).toMatchObject({ ok: true });
    await fetchActionCatalog(fetchImpl, undefined);
    expect(urls[0]).toBe('/dsh-invest/action-catalog?sessionId=s%201');
    expect(urls[1]).toBe('/dsh-invest/action-catalog');
  });

  test('traces URL carries session and limit; malformed payloads are errors', async () => {
    const urls: string[] = [];
    const fetchImpl = async (url: string) => { urls.push(url); return { ok: true, status: 200, json: async () => traces }; };
    await fetchActionTraces(fetchImpl, 's1', undefined, 25);
    expect(urls[0]).toBe('/dsh-invest/action-traces?sessionId=s1&limit=25');

    const bad = await fetchActionCatalog(async () => ({ ok: true, status: 200, json: async () => ({ actions: 'x' }) }), undefined);
    expect(bad.ok).toBe(false);
    const http = await fetchActionCatalog(async () => ({ ok: false, status: 503, json: async () => ({}) }), undefined);
    expect(http).toMatchObject({ ok: false, message: expect.stringContaining('503') });
  });
});
