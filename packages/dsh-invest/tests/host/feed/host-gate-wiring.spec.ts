/**
 * 出站读取面与按主机闸门的接线:冷却是「不发请求的直接失败」,429/5xx 才记失败,
 * 成功一次把主机从退避里放出来。
 *
 * @module tests/host/feed/host-gate-wiring
 */

import { describe, expect, it, vi } from 'vitest';
import { createFetchJson } from '../../../src/host/feed/index.ts';
import { createHostGate, type HostGateLimits } from '../../../src/host/feed/host-gate.ts';

const URL_A = 'https://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=1&fs=m:0+f:4';

function limits(overrides: Partial<HostGateLimits> = {}): Partial<HostGateLimits> {
  return {
    burst: 4,
    perSecond: 1_000,
    baseCooldownMs: 30_000,
    maxCooldownMs: 60_000,
    queueWaitMs: 200,
    queueDepth: 8,
    jitterRatio: 0,
    ...overrides,
  };
}

/** 一句就通的替身上游。 */
function response(status = 200): { status: number; json(): Promise<unknown>; text(): Promise<string> } {
  return {
    status,
    async json() { return { ok: true }; },
    async text() { return '{"ok":true}'; },
  };
}

describe('createFetchJson × host gate', () => {
  it('冷却期内在拨号之前就失败,并带上 retryAfterMs', async () => {
    const gate = createHostGate({ limits: limits({ baseCooldownMs: 30_000 }), random: () => 0.5 });
    const doFetch = vi.fn(async () => response());
    const fetchJson = createFetchJson(doFetch, 5_000, { hostGate: gate });

    gate.fail(URL_A);
    const error = await fetchJson(URL_A).catch((thrown: unknown) => thrown);
    expect(error).toMatchObject({ code: 'rate-limited' });
    expect((error as { retryAfterMs?: number }).retryAfterMs).toBeGreaterThan(29_000);
    expect(doFetch).not.toHaveBeenCalled();
  });

  it('429 让主机进冷却,下一枪不再拨号;2xx 成功后再放行', async () => {
    const gate = createHostGate({ limits: limits(), now: () => 1_000, random: () => 0.5 });
    let status = 429;
    const doFetch = vi.fn(async () => response(status));
    const fetchJson = createFetchJson(doFetch, 5_000, { hostGate: gate });

    const first = await fetchJson(URL_A);
    expect(first.status).toBe(429);
    expect(gate.cooling(URL_A)).toBe(30_000);
    expect(doFetch).toHaveBeenCalledTimes(1);

    await expect(fetchJson(URL_A)).rejects.toMatchObject({ code: 'rate-limited' });
    expect(doFetch).toHaveBeenCalledTimes(1);

    gate.succeed(URL_A);
    status = 200;
    await expect(fetchJson(URL_A)).resolves.toMatchObject({ status: 200 });
    expect(doFetch).toHaveBeenCalledTimes(2);
  });

  it('连接层失败让主机退避', async () => {
    const gate = createHostGate({ limits: limits({ baseCooldownMs: 5_000 }), now: () => 1_000, random: () => 0.5 });
    const doFetch = vi.fn(async () => {
      throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNRESET' } });
    });
    const fetchJson = createFetchJson(doFetch, 5_000, { hostGate: gate });
    await expect(fetchJson(URL_A)).rejects.toMatchObject({ code: 'upstream-error' });
    expect(gate.cooling(URL_A)).toBe(5_000);
  });

  it('突发之外的请求先排队再拨号,两次都算成功', async () => {
    const gate = createHostGate({ limits: limits({ burst: 1, perSecond: 100 }), random: () => 0.5 });
    const doFetch = vi.fn(async () => response());
    const fetchJson = createFetchJson(doFetch, 5_000, { hostGate: gate });
    const started = Date.now();
    await Promise.all([fetchJson(URL_A), fetchJson(URL_A)]);
    expect(Date.now() - started).toBeGreaterThanOrEqual(8);
    expect(doFetch).toHaveBeenCalledTimes(2);
    expect(gate.snapshot().hosts[0]?.delayed).toBeGreaterThan(0);
  });

  it('不给闸门时行为不变(直接调用方与测试替身)', async () => {
    const doFetch = vi.fn(async () => response());
    const fetchJson = createFetchJson(doFetch, 5_000);
    for (let i = 0; i < 20; i += 1) {
      await expect(fetchJson(URL_A)).resolves.toMatchObject({ status: 200 });
    }
    expect(doFetch).toHaveBeenCalledTimes(20);
  });
});
