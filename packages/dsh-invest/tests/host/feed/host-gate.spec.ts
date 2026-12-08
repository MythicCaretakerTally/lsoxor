// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 按主机的出站闸门:令牌桶、有界排队、按主机退避与诊断快照。
 *
 * 断言的是行为(等多久、还发不发、给什么分类),不是文案:冷却用注入的时钟,
 * 排队用毫秒级的真实定时器 —— 不在这里真的等十秒。
 *
 * @module tests/host/feed/host-gate
 */

import { describe, expect, it } from 'vitest';
import {
  createHostGate,
  HostGateError,
  type HostGateLimits,
} from '../../../src/host/feed/host-gate.ts';

const A = 'https://push2.eastmoney.com/api/qt/clist/get?fs=m:0+f:4';
const A_OTHER = 'https://push2.eastmoney.com/api/qt/stock/get?secid=1.000001';
const B = 'https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=1.600519';

/** 确定性限额:不抖动、冷却精确。 */
function limits(overrides: Partial<HostGateLimits> = {}): Partial<HostGateLimits> {
  return {
    burst: 2,
    perSecond: 1_000,
    baseCooldownMs: 10_000,
    maxCooldownMs: 60_000,
    queueWaitMs: 500,
    queueDepth: 8,
    jitterRatio: 0,
    ...overrides,
  };
}

describe('host gate 配额', () => {
  it('突发额度内立即放行,用完之后按稳态速率排队', async () => {
    const gate = createHostGate({ limits: limits({ burst: 2, perSecond: 100 }), random: () => 0.5 });
    const started = Date.now();
    await gate.acquire(A);
    await gate.acquire(A_OTHER);
    expect(Date.now() - started).toBeLessThan(8);
    // 100 发/秒 = 每发 10ms。
    await gate.acquire(A);
    expect(Date.now() - started).toBeGreaterThanOrEqual(8);
    const [host] = gate.snapshot().hosts;
    expect(host?.admitted).toBe(3);
    expect(host?.delayed).toBeGreaterThan(0);
  });

  it('配额按主机分账:一台排队不影响另一台', async () => {
    const gate = createHostGate({ limits: limits({ burst: 1, perSecond: 1 }), random: () => 0.5 });
    await gate.acquire(A);
    const started = Date.now();
    await gate.acquire(B);
    expect(Date.now() - started).toBeLessThan(30);
    const hosts = gate.snapshot().hosts.map((one) => one.host).sort();
    expect(hosts).toEqual(['push2.eastmoney.com', 'push2his.eastmoney.com']);
  });

  it('排队有上限:令牌远在天边时直接拒,给出可重试的等待时间', async () => {
    const gate = createHostGate({ limits: limits({ burst: 1, perSecond: 0.5, queueWaitMs: 20 }), random: () => 0.5 });
    await gate.acquire(A);
    const error = await gate.acquire(A).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(HostGateError);
    expect((error as HostGateError).reason).toBe('queue');
    expect((error as HostGateError).retryAfterMs).toBeLessThanOrEqual(20);
    expect(gate.snapshot().hosts[0]?.rejected).toBe(1);
  });

  it('排队超过等待上限也会自己退出,不把调用方挂住', async () => {
    // 每个令牌 10ms,但队列里先塞一条占住第一发;第二条的期限只有 5ms 且
    // 队列上限很大,于是它只能等到期限然后失败。
    const gate = createHostGate({ limits: limits({ burst: 1, perSecond: 100, queueWaitMs: 4, queueDepth: 8 }), random: () => 0.5 });
    await gate.acquire(A);
    const started = Date.now();
    const first = gate.acquire(A);
    const second = gate.acquire(A);
    const results = await Promise.allSettled([first, second]);
    expect(Date.now() - started).toBeLessThan(200);
    // 至少有一条被拒(期限极短),且没有挂住。
    expect(results.some((one) => one.status === 'rejected')).toBe(true);
  });
});

describe('host gate 退避', () => {
  it('失败逐次翻倍、封顶;成功一次清零', async () => {
    let now = 0;
    const gate = createHostGate({ limits: limits(), now: () => now, random: () => 0.5 });
    gate.fail(A);
    expect(gate.cooling(A)).toBe(10_000);
    gate.fail(A);
    expect(gate.cooling(A)).toBe(20_000);
    for (let i = 0; i < 10; i += 1) gate.fail(A);
    expect(gate.cooling(A)).toBe(60_000);

    now += 60_000;
    gate.succeed(A);
    expect(gate.cooling(A)).toBe(0);
    await expect(gate.acquire(A)).resolves.toBeUndefined();
  });

  it('同一台主机的不同端点共用一份退避;另一台不受影响', () => {
    const gate = createHostGate({ limits: limits(), now: () => 0, random: () => 0.5 });
    gate.fail(A);
    expect(gate.cooling(A_OTHER)).toBe(10_000);
    expect(gate.cooling(B)).toBe(0);
  });

  it('冷却期内不发令牌,给 HostGateError(cooling)', async () => {
    const gate = createHostGate({ limits: limits({ baseCooldownMs: 30_000 }), random: () => 0.5 });
    gate.fail(A);
    const error = await gate.acquire(A).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(HostGateError);
    expect((error as HostGateError).reason).toBe('cooling');
    expect((error as HostGateError).retryAfterMs).toBeGreaterThan(29_000);
  });

  it('进入冷却时把排队中的请求立即拒掉,不让它们等到期限', async () => {
    const gate = createHostGate({ limits: limits({ burst: 1, perSecond: 5, queueWaitMs: 1_000 }), random: () => 0.5 });
    await gate.acquire(A);
    const queued = gate.acquire(A).catch((thrown: unknown) => thrown);
    // 让排队先挂上,再让它失败。
    await new Promise((resolve) => { setTimeout(resolve, 5); });
    gate.fail(A);
    const error = await queued;
    expect(error).toBeInstanceOf(HostGateError);
    expect((error as HostGateError).reason).toBe('cooling');
  });

  it('抖动把冷却打散,但仍在同一档附近', () => {
    const gate = createHostGate({
      limits: limits({ baseCooldownMs: 10_000, maxCooldownMs: 60_000, jitterRatio: 0.2 }),
      now: () => 0,
      random: () => 0,
    });
    gate.fail(A);
    expect(gate.cooling(A)).toBe(8_000);
    const other = createHostGate({
      limits: limits({ baseCooldownMs: 10_000, jitterRatio: 0.2 }),
      now: () => 0,
      random: () => 1,
    });
    other.fail(A);
    expect(other.cooling(A)).toBe(12_000);
  });

  it('速率非正 = 不成闸(测试与诊断用)', async () => {
    const gate = createHostGate({ limits: limits({ perSecond: 0, burst: 1 }), random: () => 0.5 });
    for (let i = 0; i < 50; i += 1) await gate.acquire(A);
    gate.fail(A);
    expect(gate.cooling(A)).toBe(0);
    await expect(gate.acquire(A)).resolves.toBeUndefined();
  });
});

describe('host gate 快照', () => {
  it('按主机报冷却、排队、放行与被拒', async () => {
    const gate = createHostGate({ limits: limits({ burst: 1, perSecond: 0.5, queueWaitMs: 10 }), random: () => 0.5 });
    await gate.acquire(A);
    await gate.acquire(A).catch(() => undefined);
    gate.fail(B);
    const snapshot = gate.snapshot();
    expect(snapshot.limits.perSecond).toBe(0.5);
    const byHost = new Map(snapshot.hosts.map((one) => [one.host, one]));
    expect(byHost.get('push2.eastmoney.com')).toMatchObject({ admitted: 1, rejected: 1 });
    expect(byHost.get('push2his.eastmoney.com')?.cooldownMs).toBe(10_000);
  });
});
