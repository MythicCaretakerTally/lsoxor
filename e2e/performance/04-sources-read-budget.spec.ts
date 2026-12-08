/**
 * 数据源元数据的冷读账单：`/sources`（整表）vs `/sources/:id`（单条）。
 *
 * 详情模板判定与详情 K 线只需要一个 venue 的事实；这条故事把两条读路径放进
 * **同一个真实页面**的 fetch / JSON.parse 里交替跑，回答「为一条源拉整表」
 * 到底多花多少字节、多少毫秒。
 *
 * 它不打开投资 tab，也不读行情：只借页面上下文打两条只读路由，所以不受图表
 * 缓存、WS 订阅与目录预热的干扰。数字由页面自己的 `performance.now()` 采，
 * 另在 4G（40ms RTT / 1.5Mbps）+ CPU 4x 下重复一轮。
 *
 * **不对墙钟设阈值**：机器负载不同，数字只用于同一次改动前后对比；判据只有
 * 形状与量级（两条都是 200、整表至少 10 倍于单条、单条真的命中目标源）。
 *
 * @module e2e/performance/sources-read-budget
 */

import { writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { appUrl } from '../support/env.ts';
import { suppressOnboarding } from '../support/onboarding.ts';

/** 一条读样本。`bytes` 是 JSON 文本长度（UTF-16 码元），不是压缩后字节。 */
interface ReadSample {
  readonly url: string;
  readonly status: number;
  readonly bytes: number;
  readonly fetchMs: number;
  readonly bodyMs: number;
  readonly parseMs: number;
  readonly totalMs: number;
}

/** 统计一组耗时；空数组返回全 0（调用方保证非空）。 */
function stats(values: readonly number[]): { median: number; p95: number; min: number; max: number } {
  const sorted = [...values].sort((left, right) => left - right);
  const at = (q: number): number => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
  return {
    median: Number(at(0.5).toFixed(2)),
    p95: Number(at(0.95).toFixed(2)),
    min: Number((sorted[0] ?? 0).toFixed(2)),
    max: Number((sorted[sorted.length - 1] ?? 0).toFixed(2)),
  };
}

/** 一组样本的汇总。 */
function summarize(samples: readonly ReadSample[]) {
  return {
    fetch: stats(samples.map((one) => one.fetchMs)),
    body: stats(samples.map((one) => one.bodyMs)),
    parse: stats(samples.map((one) => one.parseMs)),
    total: stats(samples.map((one) => one.totalMs)),
    bytes: samples[0]?.bytes ?? 0,
    status: samples[0]?.status ?? 0,
  };
}

/** 不限速一轮读多少对；两轮交替，避免温度/缓存偏置。 */
const PAIRS_UNTHROTTLED = 10;
/** 限速一轮读多少对。 */
const PAIRS_THROTTLED = 6;

test('冷读 /sources 整表与 /sources/:id 单条', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await suppressOnboarding(page);
  await page.goto(appUrl(), { waitUntil: 'domcontentloaded', timeout: 120_000 });
  // 宿主路由随 DSH 启动注册；页面先到也没关系，等 /sources 真的可读再开始采样。
  await expect.poll(async () => page.evaluate(async () => {
    try {
      return (await fetch('/dsh-invest/sources', { cache: 'no-store' })).status;
    } catch {
      return 0;
    }
  }), { timeout: 60_000, intervals: [500, 1_000] }).toBe(200);

  /*
   * 采样函数在页面里定义：与真实客户端同一份浏览器网络栈、同一个 JSON.parse、
   * 同一个 JS 引擎。`cache: 'no-store'` 保证每次都是冷读，而不是浏览器缓存。
   */
  const readPair = async (pairs: number) => page.evaluate(async (count: number) => {
    const read = async (url: string) => {
      const from = performance.now();
      const response = await fetch(url, {
        cache: 'no-store',
        headers: { accept: 'application/json' },
      });
      const fetched = performance.now();
      const text = await response.text();
      const texted = performance.now();
      let rows = 0;
      let found = false;
      try {
        const body = JSON.parse(text) as { sources?: Array<{ id?: unknown }> };
        rows = body.sources?.length ?? 0;
        found = rows === 1 && body.sources?.[0]?.id === 'tencent';
      } catch {
        /* 形状由 status/rows 断言，这里不抛 */
      }
      const parsed = performance.now();
      return {
        url,
        status: response.status,
        bytes: text.length,
        fetchMs: Number((fetched - from).toFixed(2)),
        bodyMs: Number((texted - fetched).toFixed(2)),
        parseMs: Number((parsed - texted).toFixed(2)),
        totalMs: Number((parsed - from).toFixed(2)),
        rows,
        found,
      };
    };
    await read('/dsh-invest/sources/tencent');
    const full = [];
    const one = [];
    for (let index = 0; index < count; index += 1) {
      full.push(await read('/dsh-invest/sources'));
      one.push(await read('/dsh-invest/sources/tencent'));
    }
    return { full, one };
  }, pairs);

  const unthrottled = await readPair(PAIRS_UNTHROTTLED);

  /*
   * 4G + CPU 4x：本机 loopback 上两条路径都被 TTFB 吃掉，看不出传输差距；
   * 限速只是把「整表多出来的 transfer + parse」放大到可读，不是用户网络画像。
   */
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 40,
    downloadThroughput: (1.5 * 1024 * 1024) / 8,
    uploadThroughput: (750 * 1024) / 8,
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  let throttled: { full: ReadSample[]; one: ReadSample[] };
  try {
    throttled = await readPair(PAIRS_THROTTLED);
  } finally {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
    });
  }

  const fullRows = unthrottled.full[0]?.rows ?? 0;
  const oneRows = unthrottled.one[0]?.rows ?? 0;
  const oneFound = unthrottled.one[0]?.found ?? false;
  const fullBytes = unthrottled.full[0]?.bytes ?? 0;
  const oneBytes = unthrottled.one[0]?.bytes ?? 0;

  expect(unthrottled.full.every((sample) => sample.status === 200)).toBe(true);
  expect(unthrottled.one.every((sample) => sample.status === 200)).toBe(true);
  expect(fullRows).toBeGreaterThan(1);
  expect(oneRows).toBe(1);
  expect(oneFound).toBe(true);
  expect(fullBytes).toBeGreaterThan(oneBytes * 10);

  const report = {
    thresholds: 'none: wall-clock numbers are for before/after comparison only',
    pairs: { unthrottled: PAIRS_UNTHROTTLED, throttled: PAIRS_THROTTLED },
    unthrottled: { full: summarize(unthrottled.full), one: summarize(unthrottled.one) },
    throttled4gCpu4x: { full: summarize(throttled.full), one: summarize(throttled.one) },
    shape: { fullRows, oneRows, oneFound },
  };
  await writeFile(testInfo.outputPath('sources-read-budget.json'), JSON.stringify(report, null, 2));

  const line = (label: string, samples: readonly ReadSample[]): string => {
    const total = stats(samples.map((one) => one.totalMs));
    return `${label.padEnd(26)} ${String(samples[0]?.bytes ?? 0).padStart(7)}B  `
      + `median ${String(total.median).padStart(7)}ms  p95 ${String(total.p95).padStart(7)}ms`;
  };
  console.log([
    '──── sources read budget ────',
    line('/sources（整表）', unthrottled.full),
    line('/sources/:id（单条）', unthrottled.one),
    line('/sources @4G+CPU4x', throttled.full),
    line('/sources/:id @4G+CPU4x', throttled.one),
    `形状：整表 ${fullRows} 行；单条 ${oneRows} 行（命中 tencent=${oneFound}）`,
  ].join('\n'));
});
