// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 数据源清单的共享缓存:首帧读缓存、并发合并、失败回缓存。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SourcesFetch } from '../../src/client/sources-store.ts';
import {
  loadSourceInfo,
  loadSourceInfos,
  loadSourceRows,
  loadSources,
  peekSources,
  projectSourceInfo,
  resetSourcesStore,
  SOURCES_STORAGE_KEY,
} from '../../src/client/sources-store.ts';

const row = (id: string) => ({
  id,
  label: { zh: id, en: id },
  assetClass: 'crypto',
  venue: { capabilities: { enumerate: true } },
});

function stubFetch(payload: unknown, ok = true): Array<{ url: string; headers?: Record<string, string> }> {
  const calls: Array<{ url: string; headers?: Record<string, string> }> = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { headers?: Record<string, string> }) => {
    calls.push({ url, headers: init?.headers });
    return { ok, status: ok ? 200 : 500, json: async () => payload };
  }));
  return calls;
}

/** 按 URL 分派的替身；返回调用过的 URL。 */
function stubRoutes(
  handler: (url: string) => { ok: boolean; status: number; json(): Promise<unknown> },
): string[] {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push(url);
    return handler(url);
  }));
  return calls;
}

/** 固定响应的传输层（与 settings 面曾经的测试同形）。 */
function fakeFetch(response: { ok: boolean; status: number; json(): Promise<unknown> }): {
  fetch: SourcesFetch;
  calls: Array<{ url: string }>;
} {
  const calls: Array<{ url: string }> = [];
  return {
    calls,
    fetch: async (url) => {
      calls.push({ url });
      return response;
    },
  };
}

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const fail = (status: number, body: unknown) => ({ ok: false, status, json: async () => body });

beforeEach(() => {
  resetSourcesStore();
  vi.unstubAllGlobals();
});

describe('sources-store', () => {
  it('首帧没有缓存:读一次,写进内存与 localStorage', async () => {
    const calls = stubFetch({ sources: [row('tencent')] });
    expect(peekSources()).toBeUndefined();
    const loaded = await loadSources();
    expect(loaded?.fromCache).toBe(false);
    expect(loaded?.sources.map((one) => one.id)).toEqual(['tencent']);
    expect(calls).toHaveLength(1);
    expect(peekSources()?.map((one) => one.id)).toEqual(['tencent']);
    expect(localStorage.getItem(SOURCES_STORAGE_KEY)).toContain('tencent');
  });

  it('并发读共用一次请求', async () => {
    const calls = stubFetch({ sources: [row('sina')] });
    const [a, b] = await Promise.all([loadSources(), loadSources()]);
    expect(a?.sources[0]?.id).toBe('sina');
    expect(b?.sources[0]?.id).toBe('sina');
    expect(calls).toHaveLength(1);
  });

  it('原始行与投影共用一次请求', async () => {
    const calls = stubFetch({ sources: [row('sina')] });
    const [rows, loaded] = await Promise.all([loadSourceRows(), loadSources()]);
    expect(rows.rows).toHaveLength(1);
    expect(loaded?.sources[0]?.id).toBe('sina');
    expect(calls).toHaveLength(1);
  });

  it('窄投影与完整投影共用同一次请求与一份快照', async () => {
    const calls = stubFetch({
      sources: [{
        id: 'tencent',
        label: { zh: '腾讯行情', en: 'Tencent Finance' },
        venue: { id: 'tencent', timeframes: ['D'], maxLimit: 320 },
      }],
    });
    const [narrow, infos] = await Promise.all([loadSources(), loadSourceInfos()]);
    expect(calls).toHaveLength(1);
    expect(narrow?.sources[0]?.label).toEqual({ zh: '腾讯行情', en: 'Tencent Finance' });
    expect(infos[0]?.venue?.timeframes).toEqual(['D']);
  });

  it('60 秒内重复读不再请求', async () => {
    const calls = stubFetch({ sources: [row('sina')] });
    await loadSources();
    await loadSources();
    expect(calls).toHaveLength(1);
  });

  it('刷新页面后从 localStorage 水合', async () => {
    resetSourcesStore();
    localStorage.setItem(SOURCES_STORAGE_KEY, JSON.stringify({ at: Date.now(), sources: [row('sse')] }));
    expect(peekSources()?.map((one) => one.id)).toEqual(['sse']);
  });

  it('存储写坏时当作没有缓存', async () => {
    resetSourcesStore();
    localStorage.setItem(SOURCES_STORAGE_KEY, '{not json');
    expect(peekSources()).toBeUndefined();
  });

  it('请求失败回缓存;没有缓存时 undefined', async () => {
    stubFetch({ sources: [row('tencent')] });
    await loadSources();
    stubFetch({}, false);
    const fallback = await loadSources();
    expect(fallback?.sources[0]?.id).toBe('tencent');
    expect(fallback?.fromCache).toBe(true);
    resetSourcesStore();
    const bare = await loadSources();
    expect(bare).toBeUndefined();
  });

  it('投影认不出的行被丢弃', () => {
    expect(projectSourceInfo({ id: '' })).toBeUndefined();
    expect(projectSourceInfo({ id: 'x', label: { zh: '', en: '' } })?.label).toEqual({ zh: 'x', en: 'x' });
  });

  it('说明文字随清单一起保留：展示名认不出市场时（通达信盘后包）靠它兜底', () => {
    const info = projectSourceInfo({
      id: 'tdx',
      label: { zh: '通达信盘后包', en: 'TDX end-of-day packages' },
      description: { zh: '沪深京 A 股盘后包', en: 'whole-market A-share end-of-day quotes' },
    });
    expect(info?.description).toEqual({
      zh: '沪深京 A 股盘后包',
      en: 'whole-market A-share end-of-day quotes',
    });
  });

  it('venue 的市场声明随清单一起留给手动输入', () => {
    const info = projectSourceInfo({
      id: 'binance',
      venue: {
        capabilities: { enumerate: true },
        markets: [{ family: 'spot' }, { family: 'perp', contract: { margin: 'linear', settle: 'USDT' } }],
      },
    });
    expect(info?.venue?.markets).toEqual(['spot', 'linear-usdt']);
  });

  it('venue 的市场展示名随清单一起留给市场 tab', () => {
    const info = projectSourceInfo({
      id: 'jpx',
      label: { zh: '东京证交所', en: 'Tokyo Stock Exchange' },
      venue: {
        capabilities: { enumerate: true },
        markets: [{ family: 'stock', display: { zh: '日股', en: 'Japan stocks' } }],
      },
    });
    expect(info?.venue?.marketNames).toEqual([{ zh: '日股', en: 'Japan stocks' }]);
    expect(info?.venue?.markets).toEqual(['stock']);
  });
});

describe('loadSourceInfo（单条）', () => {
  const fullRow = {
    id: 'tencent',
    label: { zh: '腾讯行情', en: 'Tencent Finance' },
    assetClass: 'equity',
    venue: { id: 'tencent', timeframes: ['1', 'D'], maxLimit: 320 },
  };

  it('清单不在内存时只请求这一条，不拉整表', async () => {
    const calls = stubRoutes(() => ({ ok: true, status: 200, json: async () => ({ sources: [fullRow] }) }));
    const info = await loadSourceInfo('tencent');
    expect(info?.id).toBe('tencent');
    expect(info?.venue?.timeframes).toEqual(['1', 'D']);
    expect(calls).toEqual(['/dsh-invest/sources/tencent']);
  });

  it('清单已在 60 秒窗口内时直接从内存拿，不再请求', async () => {
    const calls = stubRoutes((url) => (url === '/dsh-invest/sources'
      ? { ok: true, status: 200, json: async () => ({ sources: [row('tencent')] }) }
      : { ok: false, status: 404, json: async () => ({ code: 'not-found' }) }));
    await loadSources();
    const info = await loadSourceInfo('tencent');
    expect(info?.id).toBe('tencent');
    expect(calls).toEqual(['/dsh-invest/sources']);
  });

  it('并发单条读共用一次请求', async () => {
    const calls = stubRoutes(() => ({ ok: true, status: 200, json: async () => ({ sources: [fullRow] }) }));
    const [a, b] = await Promise.all([loadSourceInfo('tencent'), loadSourceInfo('tencent')]);
    expect(a?.id).toBe('tencent');
    expect(b?.id).toBe('tencent');
    expect(calls).toHaveLength(1);
  });

  it('宿主 404 回 undefined（源真的没有了，不回退旧快照）', async () => {
    stubRoutes(() => ({ ok: false, status: 404, json: async () => ({ message: '没有这个数据源' }) }));
    await expect(loadSourceInfo('gone')).resolves.toBeUndefined();
  });

  it('读失败不抛给展示面', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down'); }));
    await expect(loadSourceInfo('tencent')).resolves.toBeUndefined();
  });

  it('单条读失败时回清单快照（过期也比没有强）', async () => {
    let failed = false;
    const calls = stubRoutes((url) => {
      if (!failed && url === '/dsh-invest/sources') {
        return { ok: true, status: 200, json: async () => ({ sources: [fullRow] }) };
      }
      return { ok: false, status: 500, json: async () => ({ message: '注册表坏了' }) };
    });
    await loadSources();
    failed = true;
    // 把清单快照推到 60 秒窗口外，单条请求才会真的发生。
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 61_000);
    try {
      const info = await loadSourceInfo('tencent');
      expect(info?.id).toBe('tencent');
      expect(calls).toEqual(['/dsh-invest/sources', '/dsh-invest/sources/tencent']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('loadSourceInfos（整表）', () => {
  it('GET /dsh-invest/sources,过滤坏条目', async () => {
    const { fetch, calls } = fakeFetch(ok({
      sources: [
        { id: 'plugin-x', label: { zh: 'Plugin X', en: 'Plugin X' }, description: { zh: '插件行情', en: 'Plugin quote' } },
        { id: 'binance', label: { zh: 'Binance', en: 'Binance' }, builtin: true, dynamicScreen: true, assetClass: 'crypto', marketType: 'spot', order: 0 },
        { id: '', label: { zh: 'bad', en: 'bad' } },
        { id: 123, label: null },
        null,
      ],
    }));
    await expect(loadSourceInfos(fetch)).resolves.toEqual([
      { id: 'plugin-x', label: { zh: 'Plugin X', en: 'Plugin X' }, description: { zh: '插件行情', en: 'Plugin quote' } },
      {
        id: 'binance', label: { zh: 'Binance', en: 'Binance' }, builtin: true, dynamicScreen: true,
        assetClass: 'crypto', marketType: 'spot', order: 0,
      },
    ]);
    expect(calls[0]?.url).toBe('/dsh-invest/sources');
  });

  it('HTTP 失败:优先说明,否则状态码', async () => {
    await expect(loadSourceInfos(fakeFetch(fail(503, { message: '没有接上插件' })).fetch)).rejects.toThrow('没有接上插件');
    await expect(loadSourceInfos(fakeFetch(fail(500, {})).fetch)).rejects.toThrow(/HTTP 500/);
  });

  it('缺 sources 数组 → 形状错误', async () => {
    await expect(loadSourceInfos(fakeFetch(ok({})).fetch)).rejects.toThrow(/sources/);
  });
});

describe('loadSourceInfos 缓存', () => {
  it('并发调用共用一次请求', async () => {
    const { fetch, calls } = fakeFetch(ok({ sources: [{ id: 'binance', label: 'Binance' }] }));
    const [a, b] = await Promise.all([loadSourceInfos(fetch), loadSourceInfos(fetch)]);
    expect(a).toEqual(b);
    expect(calls).toHaveLength(1);
  });

  it('60 秒内重复调用不再请求', async () => {
    const { fetch, calls } = fakeFetch(ok({ sources: [{ id: 'binance', label: 'Binance' }] }));
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    try {
      await loadSourceInfos(fetch);
      now.mockReturnValue(1_000_000 + 59_999);
      await loadSourceInfos(fetch);
      expect(calls).toHaveLength(1);
    } finally {
      now.mockRestore();
    }
  });

  it('过了新鲜窗口会重读', async () => {
    const { fetch, calls } = fakeFetch(ok({ sources: [{ id: 'binance', label: 'Binance' }] }));
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    try {
      await loadSourceInfos(fetch);
      now.mockReturnValue(1_000_000 + 60_001);
      await loadSourceInfos(fetch);
      expect(calls).toHaveLength(2);
    } finally {
      now.mockRestore();
    }
  });
});

describe('loadSourceInfos 的 venue 投影', () => {
  it('带 venue 的源解析出 id/timeframes/maxLimit;坏 venue 被丢掉', async () => {
    const { fetch } = fakeFetch(ok({
      sources: [
        {
          id: 'tencent',
          label: '腾讯行情',
          venue: { id: 'tencent', timeframes: ['1', 'D'], maxLimit: 320 },
        },
        { id: 'broken', label: 'Broken', venue: { id: 'broken', timeframes: 'D' } },
        { id: 'no-max', label: 'No max', venue: { id: 'no-max', timeframes: ['D'] } },
        { id: 'bad-id', label: 'Bad id', venue: { id: 123, timeframes: ['D'] } },
        { id: 'empty-times', label: 'Empty', venue: { id: 'empty-times', timeframes: [] } },
        { id: 'mixed', label: 'Mixed', venue: { id: 'mixed', timeframes: [1, 'D', ' '] } },
      ],
    }));
    const sources = await loadSourceInfos(fetch);
    expect(sources[0]?.venue).toEqual({ id: 'tencent', timeframes: ['1', 'D'], maxLimit: 320 });
    expect(sources[1]?.venue).toBeUndefined();
    expect(sources[2]?.venue).toEqual({ id: 'no-max', timeframes: ['D'], maxLimit: 0 });
    expect(sources[3]?.venue).toBeUndefined();
    expect(sources[4]?.venue).toBeUndefined();
    expect(sources[5]?.venue).toEqual({ id: 'mixed', timeframes: ['D'], maxLimit: 0 });
  });

  it('保留 markets/defaultMarket(多市场 venue 的 family 来源);坏项逐条丢', async () => {
    const { fetch } = fakeFetch(ok({
      sources: [
        {
          id: 'merged',
          label: 'Merged',
          venue: {
            id: 'merged',
            timeframes: ['60'],
            maxLimit: 500,
            markets: [
              { family: 'spot' },
              { family: 'perp', contract: { margin: 'linear', settle: 'USDT' } },
              { family: 'perp', contract: { margin: 'linear' } },
              { family: 'nope' },
              'spot',
            ],
            defaultMarket: 'linear-usdt',
            ticks: { spot: { price: 0.01, amount: 0.001 }, bad: { price: 0, amount: 1 } },
          },
        },
        {
          id: 'bad-default',
          label: 'Bad default',
          venue: { id: 'bad-default', timeframes: ['60'], markets: 'spot', defaultMarket: 7 },
        },
      ],
    }));
    const sources = await loadSourceInfos(fetch);
    expect(sources[0]?.venue).toEqual({
      id: 'merged',
      timeframes: ['60'],
      maxLimit: 500,
      markets: [{ family: 'spot' }, { family: 'perp', contract: { margin: 'linear', settle: 'USDT' } }],
      defaultMarket: 'linear-usdt',
      ticks: { spot: { price: 0.01, amount: 0.001 } },
    });
    // 形状不对的字段只是缺席,不连累整条 venue。
    expect(sources[1]?.venue).toEqual({ id: 'bad-default', timeframes: ['60'], maxLimit: 0 });
  });

  it('保留 clock/symbolIcon/capabilities;坏 clock 只丢时钟,不丢整条源', async () => {
    const { fetch } = fakeFetch(ok({
      sources: [
        {
          id: 'tencent',
          label: '腾讯行情',
          venue: {
            id: 'tencent',
            timeframes: ['1', 'D'],
            maxLimit: 320,
            displayName: { zh: '腾讯行情', en: 'Tencent Finance' },
            requiresApiKey: true,
            clock: {
              timezone: 'Asia/Shanghai',
              sessions: [{ open: '09:30', close: '11:30' }, { open: '13:00', close: '15:00' }],
            },
            symbolIcon: 'https://example.test/{ticker}.png',
            capabilities: { enumerate: true, stream: true, symbolInfo: true },
            caps: {
              catalog: { markets: ['stock'] },
              history: { markets: ['stock'], timeframes: ['1d'], pageSize: 320, adjust: ['none'] },
              stream: { channels: ['bars'], markets: ['stock'], unwatch: true },
            },
          },
        },
        {
          id: 'broken-clock',
          label: 'Broken clock',
          venue: {
            id: 'broken-clock',
            timeframes: ['D'],
            clock: { timezone: 'Asia/Shanghia', sessions: [{ open: '09:30', close: '15:00' }] },
          },
        },
        {
          id: 'broken-caps',
          label: 'Broken caps',
          venue: {
            id: 'broken-caps',
            timeframes: ['D'],
            capabilities: { enumerate: 'yes', stream: true, symbolInfo: true },
            caps: { history: 'nope', catalog: [] },
          },
        },
      ],
    }));
    const sources = await loadSourceInfos(fetch);
    expect(sources[0]?.venue).toEqual({
      id: 'tencent',
      timeframes: ['1', 'D'],
      maxLimit: 320,
      displayName: { zh: '腾讯行情', en: 'Tencent Finance' },
      requiresApiKey: true,
      clock: {
        timezone: 'Asia/Shanghai',
        sessions: [{ open: '09:30', close: '11:30' }, { open: '13:00', close: '15:00' }],
        holidays: [],
      },
      symbolIcon: 'https://example.test/{ticker}.png',
      capabilities: { enumerate: true, stream: true, symbolInfo: true },
      caps: {
        catalog: { markets: ['stock'] },
        history: { markets: ['stock'], timeframes: ['1d'], pageSize: 320, adjust: ['none'] },
        stream: { channels: ['bars'], markets: ['stock'], unwatch: true },
      },
    });
    expect(sources[1]?.venue).toEqual({ id: 'broken-clock', timeframes: ['D'], maxLimit: 0 });
    expect(sources[2]?.venue).toEqual({ id: 'broken-caps', timeframes: ['D'], maxLimit: 0 });
  });
});
