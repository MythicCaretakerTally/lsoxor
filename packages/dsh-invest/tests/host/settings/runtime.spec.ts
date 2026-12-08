// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 每个工作区的运行时:设置、行情实例与更新检查都按同一个根。
 *
 * 这里不碰网络:上游 `fetchImpl` 是注入的。要证明的是「改设置之后下一次取行情真的
 * 换了实例」—— 那是「改代理不用重启宿主」这句话的全部内容。
 * @module tests/host/settings/runtime
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBarsDiskCache } from '../../../src/host/feed/bars-cache.ts';
import type { FetchImpl } from '../../../src/host/feed/index.ts';
import { createInvestRuntime } from '../../../src/host/settings/runtime.ts';
import { globalInvestDir } from '../../../src/host/paths.ts';
import { DEFAULT_SETTINGS, type InvestSettings } from '../../../src/shared/settings.ts';

/** 两个临时工作区。 */
let rootA = '';
let rootB = '';

/** 当前「会话」指向哪个根。 */
let current = '';

/** 记录上游调用。 */
interface Upstream {
  calls: string[];
  fetchImpl: FetchImpl;
}

/** 造一个按 URL 记账的 fetch。 */
function upstream(options: { readonly body?: unknown; readonly status?: number } = {}): Upstream {
  const calls: string[] = [];
  return {
    calls,
    fetchImpl: async (url) => {
      calls.push(url);
      return {
        status: options.status ?? 200,
        json: async () => options.body ?? [[1_600_000_000_000, '1', '2', '0.5', '1.5', '100']],
      };
    },
  };
}

/** 造运行时;`current` 决定解析到哪个根。 */
function makeRuntime(fetchImpl: FetchImpl, warn: (message: string) => void = () => {}) {
  return createInvestRuntime({
    resolveRoot: async () => current,
    fetchImpl,
    warn,
  });
}

/** 一次读行情的固定查询。 */
const query = {
  venue: 'myapi',
  ticker: 'BTC/USD',
  timeframe: '60',
  from: 1_600_000_000_000,
  to: 1_600_100_000_000,
  limit: 2,
};

beforeEach(async () => {
  rootA = await mkdtemp(join(tmpdir(), 'dsh-invest-runtime-a-'));
  rootB = await mkdtemp(join(tmpdir(), 'dsh-invest-runtime-b-'));
  current = rootA;
});

afterEach(async () => {
  await rm(rootA, { recursive: true, force: true });
  await rm(rootB, { recursive: true, force: true });
});

describe('设置', () => {
  it('没有文件时读到出厂值', async () => {
    const runtime = makeRuntime(upstream().fetchImpl);
    await expect(runtime.read()).resolves.toEqual(DEFAULT_SETTINGS);
  });

  it('写进去之后读得到(内存权威),并且落在这个根上', async () => {
    const runtime = makeRuntime(upstream().fetchImpl);
    const saved = await runtime.write({ proxy: { enabled: true, url: 'http://127.0.0.1:7890' } });
    expect(saved.proxy.enabled).toBe(true);
    await expect(runtime.read()).resolves.toEqual(saved);
    // 换一个根:看不到 A 的设置。
    current = rootB;
    await expect(runtime.read()).resolves.toEqual(DEFAULT_SETTINGS);
  });

  it('同一个根共用一个 store(否则内存缓存会互相覆盖)', async () => {
    const runtime = makeRuntime(upstream().fetchImpl);
    const first = await runtime.settings();
    const second = await runtime.settings();
    expect(second).toBe(first);
  });
});

/** 一份只含一个自定义源、指向 `base` 的设置。 */
function customAt(base: string) {
  return {
    custom: [{
      id: 'myapi',
      label: 'Mine',
      urlTemplate: `${base}/bars?symbol={ticker}`,
      enabled: true,
    }],
  };
}

describe('行情', () => {
  it('用这个根的数据源配置', async () => {
    const recording = upstream();
    const runtime = makeRuntime(recording.fetchImpl);
    await runtime.write(customAt('https://mirror.test'));
    await runtime.feed().then((feed) => feed.bars(query));
    expect(recording.calls[0]?.startsWith('https://mirror.test/bars?symbol=BTC%2FUSD')).toBe(true);
  });

  it('设置没变时复用同一个实例(缓存与单飞有意义)', async () => {
    const recording = upstream();
    const runtime = makeRuntime(recording.fetchImpl);
    await runtime.write(customAt('https://a.test'));
    const feed = await runtime.feed();
    await feed.bars(query);
    // 第二次:拿到的还是同一个实例,于是 LRU 命中、不再打上游。
    const again = await runtime.feed();
    expect(again).toBe(feed);
    await again.bars(query);
    expect(recording.calls).toHaveLength(1);
  });

  it('并发两次 feed() 冷启动只建一份实例（不是各建各的 LRU/落盘门面）', async () => {
    let built = 0;
    const runtime = createInvestRuntime({
      resolveRoot: async () => current,
      fetchImpl: upstream().fetchImpl,
      diskCacheFor: (root) => {
        built += 1;
        return createBarsDiskCache({ root: join(root, '.dsh', 'invest', 'cache'), warn: () => {} });
      },
    });
    const [first, second] = await Promise.all([runtime.feed(), runtime.feed()]);
    expect(second).toBe(first);
    expect(built).toBe(1);
  });

  it('行情读路径的拨号也发 feed.request(与数据面共用同一份遥测)', async () => {
    const events: string[] = [];
    const runtime = createInvestRuntime({
      resolveRoot: async () => current,
      fetchImpl: upstream().fetchImpl,
      telemetry: (name) => { events.push(name); },
    });
    await runtime.write(customAt('https://a.test'));
    await (await runtime.feed()).bars(query);
    expect(events).toContain('feed.request');
  });

  it('设置变了 → 造新实例(代理/baseUrl 不用重启宿主就生效)', async () => {
    const recording = upstream();
    const runtime = makeRuntime(recording.fetchImpl);
    await runtime.write(customAt('https://a.test'));
    const first = await runtime.feed();
    await first.bars(query);
    await runtime.write(customAt('https://b.test'));
    const second = await runtime.feed();
    expect(second).not.toBe(first);
    await second.bars(query);
    expect(recording.calls).toEqual([
      expect.stringContaining('https://a.test'),
      expect.stringContaining('https://b.test'),
    ]);
  });

  it('不同工作区各有各的实例', async () => {
    const runtime = makeRuntime(upstream().fetchImpl);
    await runtime.write(customAt('https://a.test'));
    const feedA = await runtime.feed();
    current = rootB;
    await runtime.write(customAt('https://b.test'));
    const feedB = await runtime.feed();
    expect(feedB).not.toBe(feedA);
  });
});

describe('更新检查', () => {
  it('装配侧没有接检查实现时回答「本部署不支持」,而不是抛错', async () => {
    const runtime = makeRuntime(upstream().fetchImpl);
    await expect(runtime.updateCheck()).resolves.toMatchObject({
      check: { state: 'unavailable', reason: 'host' },
      cached: false,
    });
  });

  it('把 force 原样交给装配侧的实现', async () => {
    const seen: Array<{ force?: boolean } | undefined> = [];
    const runtime = createInvestRuntime({
      resolveRoot: async () => current,
      updateCheck: async (options) => {
        seen.push(options);
        return {
          check: { state: 'up-to-date', bundle: { name: 'b', installed: '1.0.0' } },
          channel: 'latest',
          checkedAt: 9,
          cached: false,
        };
      },
      now: () => 9,
    });
    await expect(runtime.updateCheck(undefined, { force: true })).resolves.toMatchObject({ checkedAt: 9 });
    expect(seen).toEqual([{ force: true }]);
  });
});

describe('设置类型', () => {
  it('write 返回规整后的设置(非法值被宿主纠正)', async () => {
    const runtime = makeRuntime(upstream().fetchImpl);
    const saved: InvestSettings = await runtime.write({ proxy: { enabled: 'yes' as never, url: 42 as never } });
    expect(saved.proxy).toEqual({ enabled: false, url: '' });
  });
});

describe('插件 venue 的晚注册', () => {
  it('venueSignature 变化后下一次 feed 重建,新 venue 立即可取', async () => {
    const venues: import('../../../src/host/feed/venues.ts').Venue[] = [];
    const up = upstream();
    const runtime = createInvestRuntime({
      resolveRoot: async () => current,
      fetchImpl: up.fetchImpl,
      pluginVenues: () => venues,
      venueSignature: () => venues.map((venue) => venue.id).join(','),
    });

    const before = await runtime.feed();
    await expect(before.bars({ venue: 'tencent', ticker: 'sh600519', timeframe: 'D' }))
      .rejects.toMatchObject({ code: 'not-covered' });

    venues.push({
      id: 'tencent',
      provider: 'tencent',
      timeframes: ['D'],
      maxLimit: 320,
      notCoveredStatus: [],
      request: () => ({ url: 'https://example.test/bars' }),
      parse: () => [{ time: 1, open: 1, high: 2, low: 0.5, close: 1.5 }],
    });

    const after = await runtime.feed();
    expect(after).not.toBe(before);
    const result = await after.bars({ venue: 'tencent', ticker: 'sh600519', timeframe: 'D', limit: 1 });
    expect(result.bars[0]?.close).toBe(1.5);
  });

  it('签名不变时复用同一个实例', async () => {
    const venues = [{
      id: 'tencent', provider: 'tencent', timeframes: ['D'], maxLimit: 320, notCoveredStatus: [],
      request: () => ({ url: 'https://example.test/bars' }),
      parse: () => [{ time: 1, open: 1, high: 2, low: 0.5, close: 1.5 }],
    }];
    const runtime = createInvestRuntime({
      resolveRoot: async () => current,
      fetchImpl: upstream().fetchImpl,
      pluginVenues: () => venues,
      venueSignature: () => venues.map((venue) => venue.id).join(','),
    });
    expect(await runtime.feed()).toBe(await runtime.feed());
  });
});

/** 一次带计数的根解析：跨签名/多调一次都能看见。 */
function countingRuntime(fetchImpl: FetchImpl) {
  let calls = 0;
  const runtime = createInvestRuntime({
    resolveRoot: async () => { calls += 1; return current; },
    fetchImpl,
  });
  return { runtime, calls: () => calls };
}

describe('runtime.fetchJson', () => {
  it('fetchJson 用这一次构建的 entry：只解析一次根，不回读 feeds 表', async () => {
    const { runtime, calls } = countingRuntime(async () => ({
      status: 200,
      text: async () => '{}',
      json: async () => ({}),
    }));
    expect(typeof await runtime.fetchJson()).toBe('function');
    // 旧实现会在 feedOf 之后再 resolveRoot 一次（并把一个期间换过签名的实例当成
    // 本次的出站面）。
    expect(calls()).toBe(1);
  });

  it('跨签名并发：fetchJson 与 feed 共用同一次构建，旧构建不覆盖新实例', async () => {
    let built = 0;
    const runtime = createInvestRuntime({
      resolveRoot: async () => current,
      fetchImpl: async () => ({ status: 200, json: async () => ({ ok: true }) }),
      diskCacheFor: (root) => {
        built += 1;
        return createBarsDiskCache({ root: join(root, '.dsh', 'invest', 'cache'), warn: () => {} });
      },
    });
    await runtime.write(customAt('https://a.test'));
    const feedA = await runtime.feed();
    await runtime.write(customAt('https://b.test'));

    const [feedB, jsonB] = await Promise.all([runtime.feed(), runtime.fetchJson()]);
    expect(feedB).not.toBe(feedA);
    expect(typeof jsonB).toBe('function');
    // A 建一次 + B 建一次；fetchJson 搭 feed() 的 B 构建，不重复建。
    expect(built).toBe(2);
    // 再取仍是最新签名：旧构建没有把 B 覆盖回去。
    expect(await runtime.feed()).toBe(feedB);
  });

  it('按主机记账:pacing() 报出当前限额与刚打过的上游', async () => {
    const runtime = makeRuntime(async () => ({
      status: 200,
      text: async () => '{"ok":true}',
      json: async () => ({ ok: true }),
    }));
    const transport = await runtime.fetchJson();
    await transport('https://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=1');
    await transport('https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=1.600519');
    const snapshot = runtime.pacing();
    expect(snapshot.limits).toMatchObject({ burst: 10, perSecond: 5 });
    expect(snapshot.hosts.map((one) => one.host).sort())
      .toEqual(['push2.eastmoney.com', 'push2his.eastmoney.com']);
    expect(snapshot.hosts.every((one) => one.admitted === 1)).toBe(true);
  });

  it('解构出来也能用(不依赖 this),而且与行情共用同一个出站面', async () => {
    const { fetchJson } = makeRuntime(async () => ({
      status: 200,
      text: async () => '{"ok":true}',
      json: async () => ({ ok: true }),
    }));
    const transport = await fetchJson();
    await expect(transport('https://example.test/x')).resolves.toMatchObject({ status: 200 });
  });
});

describe('全局设置拆分', () => {
  it('旧的整份工作区设置拆到全局，proxy 留在工作区', async () => {
    await mkdir(join(rootA, '.dsh', 'invest'), { recursive: true });
    await writeFile(join(rootA, '.dsh', 'invest', 'settings.json'), JSON.stringify({
      schemaVersion: 1,
      general: { compact: true },
      proxy: { enabled: true, url: 'http://127.0.0.1:4780' },
    }), 'utf8');
    const runtime = makeRuntime(upstream().fetchImpl);
    const first = await runtime.read();
    expect(first.general.compact).toBe(true);
    expect(first.proxy.enabled).toBe(true);

    const globalRaw = JSON.parse(await readFile(join(globalInvestDir(), 'settings.json'), 'utf8')) as Record<string, unknown>;
    expect('proxy' in globalRaw).toBe(false);
    expect(globalRaw['general']).toEqual({ compact: true });
    const workspaceRaw = JSON.parse(await readFile(join(rootA, '.dsh', 'invest', 'settings.json'), 'utf8')) as Record<string, unknown>;
    expect(Object.keys(workspaceRaw).sort()).toEqual(['proxy', 'schemaVersion']);

    current = rootB;
    const second = await runtime.read();
    expect(second.general.compact).toBe(true);
    expect(second.proxy.enabled).toBe(false);
  });
});
