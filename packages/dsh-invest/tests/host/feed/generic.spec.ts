/**
 * 按设置造数据源:内置 baseUrl 覆盖、通用 provider、以及出站传输面的选择。
 *
 * 上游仍然是注入的 `fetchImpl`,所以这一层不碰网络;它回答的是「设置里的字符串
 * 真的变成请求了吗」——URL 拼错属于「不报错、只是取不到数」的那类故障。
 * @module tests/host/feed/generic
 */

import { describe, expect, it } from 'vitest';
import {
  createFetchJsonFor,
  createHostFeedFor,
  type FetchImpl,
} from '../../../src/host/feed/index.ts';
import {
  GENERIC_TIMEFRAMES,
  createVenues,
  parseGenericBars,
  renderUrlTemplate,
} from '../../../src/host/feed/venues.ts';
import { createInvestHandler } from '../../../src/index.ts';
import { DEFAULT_PREFS } from '../../../src/shared/prefs.ts';
import { DEFAULT_SETTINGS, normalizeSettings, type InvestSettings } from '../../../src/shared/settings.ts';

/** 一根通用数据源的原始行。 */
function row(time: number, close = 1.5): unknown[] {
  return [time, '1', '2', '0.5', String(close), '100'];
}

/** 记录上游调用的 fetch。 */
function recorder(body: unknown = [row(1_600_000_000_000)]): {
  fetchImpl: FetchImpl;
  calls: Array<{ url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } }>;
} {
  const calls: Array<{ url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } }> = [];
  const fetchImpl: FetchImpl = async (url, init) => {
    calls.push({ url, ...(init === undefined ? {} : { init }) });
    return { status: 200, json: async () => body };
  };
  return { fetchImpl, calls };
}

/**
 * 在出厂设置上打补丁。
 *
 * 补丁刻意是 `unknown` 字典:这些用例要喂的是**宿主会收到的形状**(可能只有
 * 一两个字段),而不是类型完备的 `InvestSettings` —— 后者由 normalize 负责。
 */
function settingsWith(patch: Record<string, unknown>): InvestSettings {
  return normalizeSettings({ ...DEFAULT_SETTINGS, ...patch });
}

describe('createVenues', () => {
  it('出厂设置没有内置 venue:微内核把交易所实现全部交给插件', () => {
    expect(createVenues(DEFAULT_SETTINGS)).toEqual([]);
  });



  it('交易所 Key 派生的源是独立 venue,请求走自己的 origin', () => {
    const settings = normalizeSettings({
      exchanges: [{
        id: 'binance-live-test1',
        exchange: 'binance',
        mode: 'live',
        label: 'test',
        createdAt: 1,
        updatedAt: 1,
        proxy: { mode: 'global', url: '' },
        capabilities: [],
        accountIds: [],
        sourceIds: ['binance_spot_test1', 'binance_perp_test1'],
      }],
      exchangeSources: [
        {
          id: 'binance_spot_test1', label: 'spot', baseUrl: 'https://spot.mirror.test', enabled: true,
          proxy: { mode: 'global', url: '' }, connectionId: 'binance-live-test1', market: 'spot',
        },
        {
          id: 'binance_perp_test1', label: 'perp', baseUrl: 'https://fapi.mirror.test', enabled: true,
          proxy: { mode: 'global', url: '' }, connectionId: 'binance-live-test1', market: 'perp',
        },
      ],
    });
    // 微内核不内置任何交易所适配器:没有工厂时派生源不可取数。
    expect(createVenues(settings).find((venue) => venue.id === 'binance_spot_test1')).toBeUndefined();
    // 工厂由适配器提供;核心只负责把它拼进 venue 列表,id 与 origin 都跟着设置走。
    const factory = (source: { id: string; baseUrl: string }) => ({
      id: source.id,
      provider: 'binance',
      timeframes: ['60'],
      maxLimit: 1000,
      notCoveredStatus: [400],
      request: () => ({ url: source.baseUrl }),
      parse: () => [],
    });
    const spot = createVenues(settings, [], factory as never).find((venue) => venue.id === 'binance_spot_test1')!;
    expect(spot.request!({ ticker: 'BTCUSDT', timeframe: '60', from: 1, to: 2, limit: 10 }).url)
      .toBe('https://spot.mirror.test');
  });

  it('插件交易所的 venue 工厂接管派生源;缺省工厂不认非 Binance 源', () => {
    const settings = normalizeSettings({
      exchanges: [{
        id: 'okx-live-a1', exchangeId: 'okx', mode: 'live', label: 'OKX', createdAt: 1, updatedAt: 1,
        proxy: { mode: 'global', url: '' }, capabilities: [], accountIds: [], sourceIds: ['okx_spot_x'],
      }],
      exchangeSources: [{
        id: 'okx_spot_x', label: 'spot', baseUrl: 'https://okx.test', enabled: true,
        proxy: { mode: 'global', url: '' }, connectionId: 'okx-live-a1', exchangeId: 'okx', market: 'spot',
      }],
    });
    expect(createVenues(settings).find((venue) => venue.id === 'okx_spot_x')).toBeUndefined();
    const venue = createVenues(settings, [], (source) => source.exchangeId === 'okx'
      ? {
        id: source.id,
        provider: 'generic',
        timeframes: ['60'],
        maxLimit: 100,
        notCoveredStatus: [400],
        request: () => ({ url: source.baseUrl }),
        parse: () => [],
      }
      : undefined).find((item) => item.id === 'okx_spot_x');
    expect(venue!.request!({ ticker: 'BTC', timeframe: '60', from: 1, to: 2, limit: 10 }).url).toBe('https://okx.test');
  });

  it('启用的自定义源出现在列表里,时间周期是全集', () => {
    const settings = settingsWith({
      custom: [{ id: 'myapi', urlTemplate: 'https://example.test/bars' }],
    });
    const venue = createVenues(settings).find((one) => one.id === 'myapi')!;
    expect(venue.timeframes).toEqual(GENERIC_TIMEFRAMES);
    expect(venue.maxLimit).toBe(5000);
    expect(venue.notCoveredStatus).toEqual([400, 404]);
  });

  it('禁用的自定义源不出现;全部禁用时返回空列表(不是抛错)', () => {
    const settings = settingsWith({
      builtins: DEFAULT_SETTINGS.builtins.map((one) => ({ ...one, enabled: false })),
      custom: [{ id: 'myapi', urlTemplate: 'https://example.test/bars', enabled: false }],
    });
    expect(createVenues(settings)).toEqual([]);
  });
});

describe('每个源自己的代理', () => {
  it('全局 / 不使用 / 专用代理分别生效', async () => {
    const endpoints: string[] = [];
    const settings = normalizeSettings({
      proxy: { enabled: true, url: 'http://global.test:7890' },
      custom: [
        { id: 'a', urlTemplate: 'https://a.test/bars', proxy: { mode: 'custom', url: 'http://a.test:1111' } },
        { id: 'b', urlTemplate: 'https://b.test/bars', proxy: { mode: 'none' } },
      ],
    });
    const feed = createHostFeedFor(settings, {
      fetchImpl: async () => ({ status: 200, json: async () => [] }),
      createProxy: (endpoint) => {
        endpoints.push(`${endpoint.host}:${endpoint.port}`);
        return async () => ({ status: 200, json: async () => [] });
      },
    });
    for (const venue of ['a', 'b']) {
      await feed.bars({ venue, ticker: 'BTC', timeframe: '60', limit: 2 }).catch(() => undefined);
    }
    expect(endpoints).toEqual(['a.test:1111']);
  });
});

describe('renderUrlTemplate', () => {
  const query = { ticker: 'BTC/USD', timeframe: 'D', from: 10, to: 20, limit: 30 };

  it('五个占位符都替换,ticker/timeframe 做 URL 编码', () => {
    expect(renderUrlTemplate(
      'https://x.test/{ticker}?tf={timeframe}&from={from}&to={to}&n={limit}',
      query,
    )).toBe('https://x.test/BTC%2FUSD?tf=D&from=10&to=20&n=30');
  });

  it('不认识的占位符原样保留(将来加参数不会静默吃掉)', () => {
    expect(renderUrlTemplate('https://x.test/{ticker}?x={nope}', query))
      .toBe('https://x.test/BTC%2FUSD?x={nope}');
  });

  it('没有占位符时原样返回', () => {
    expect(renderUrlTemplate('https://x.test/fixed', query)).toBe('https://x.test/fixed');
  });
});

describe('parseGenericBars', () => {
  it('数组形态:[time, open, high, low, close, volume]', () => {
    expect(parseGenericBars([row(2, 2), row(1, 1)])).toEqual([
      { time: 1, open: 1, high: 2, low: 0.5, close: 1, volume: 100 },
      { time: 2, open: 1, high: 2, low: 0.5, close: 2, volume: 100 },
    ]);
  });

  it('{ bars: [...] } 形态;缺 volume 时不补 0', () => {
    expect(parseGenericBars({ bars: [[1, 1, 2, 0.5, 1.5]] }))
      .toEqual([{ time: 1, open: 1, high: 2, low: 0.5, close: 1.5 }]);
    expect(parseGenericBars([[1, 1, 2, 0.5, 1.5, null]])[0]?.volume).toBeUndefined();
  });

  it('形状不符 / 行不是数组 / 数字读不出来 → 抛错', () => {
    expect(() => parseGenericBars({ nope: 1 })).toThrow(/既不是数组/);
    expect(() => parseGenericBars([1])).toThrow(/不是数组/);
    expect(() => parseGenericBars([['x', 1, 2, 0.5, 1.5]])).toThrow(/不是数字/);
    expect(() => parseGenericBars([[1, 1, 2, 0.5, 1.5, 'x']])).toThrow(/不是数字/);
    expect(() => parseGenericBars(null)).toThrow();
  });
});

describe('createHostFeedFor:配置真的进了请求', () => {
  it('自定义源:模板 + 解析 + 通过 /data 的 venue id', async () => {
    const { fetchImpl, calls } = recorder({ bars: [row(1_600_000_000_000)] });
    const feed = createHostFeedFor(
      settingsWith({
        custom: [{
          id: 'myapi',
          label: 'My API',
          urlTemplate: 'https://example.test/bars?symbol={ticker}&tf={timeframe}&n={limit}',
          enabled: true,
        }],
      }),
      { fetchImpl },
    );
    const result = await feed.bars({
      venue: 'myapi',
      ticker: 'BTC/USD',
      timeframe: '60',
      from: 1_600_000_000_000,
      to: 1_600_100_000_000,
      limit: 10,
    });
    expect(calls[0]?.url).toBe('https://example.test/bars?symbol=BTC%2FUSD&tf=60&n=10');
    expect(result.bars[0]?.close).toBe(1.5);
  });

  it('禁用的源在路由上是 not-covered(不会偷偷继续取数)', async () => {
    const { fetchImpl, calls } = recorder();
    const feed = createHostFeedFor(
      settingsWith({ builtins: [{ id: 'binance', enabled: false }] }),
      { fetchImpl },
    );
    await expect(feed.bars({ venue: 'binance', ticker: 'BTCUSDT', timeframe: '60' }))
      .rejects.toMatchObject({ code: 'not-covered' });
    expect(calls).toEqual([]);
  });
});

describe('端到端:自定义 provider 走 /data/:venue/bars', () => {
  it('路由把 venue 当 provider id,返回通用源的 K 线', async () => {
    const { fetchImpl, calls } = recorder({ bars: [row(1_600_000_000_000)] });
    const feed = createHostFeedFor(
      settingsWith({
        custom: [{
          id: 'myapi',
          urlTemplate: 'https://example.test/bars?symbol={ticker}&n={limit}',
        }],
      }),
      { fetchImpl },
    );
    const handler = createInvestHandler(DEFAULT_PREFS, undefined, { feed }) as unknown as (
      req: unknown,
      res: unknown,
    ) => Promise<void>;
    const res = {
      statusCode: 0,
      headers: {} as Record<string, string>,
      body: '',
      setHeader(name: string, value: string) { res.headers[name] = value; },
      end(body?: string) { res.body = body ?? ''; },
    };
    await handler({
      method: 'GET',
      url: '/data/myapi/bars?ticker=BTC&timeframe=60&limit=10',
      socket: { remoteAddress: '127.0.0.1' },
    }, res);
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { bars: unknown[]; asOf: number };
    expect(body.bars).toHaveLength(1);
    expect(body.asOf).toBeTypeOf('number');
    expect(calls[0]?.url).toBe('https://example.test/bars?symbol=BTC&n=10');
  });
});

describe('createFetchJsonFor:代理选择', () => {
  it('代理关闭 → 用注入的直连 fetch', async () => {
    const { fetchImpl, calls } = recorder({ ok: true });
    const fetchJson = createFetchJsonFor(DEFAULT_SETTINGS, { fetchImpl });
    await expect(fetchJson('https://example.test/x')).resolves.toEqual({ status: 200, body: { ok: true } });
    expect(calls.map((call) => call.url)).toEqual(['https://example.test/x']);
  });

  it('非 JSON 响应 → body 保留原始文本(RSS/XML provider 用)', async () => {
    const fetchImpl = async () => ({
      status: 200,
      json: async () => { throw new SyntaxError('not json'); },
      text: async () => '<?xml version="1.0"?><rss><channel/></rss>',
    });
    const fetchJson = createFetchJsonFor(DEFAULT_SETTINGS, { fetchImpl });
    await expect(fetchJson('https://example.test/rss')).resolves.toEqual({
      status: 200,
      body: '<?xml version="1.0"?><rss><channel/></rss>',
    });
  });

  it('代理开启且地址合法 → 用代理读取面(注入的 fetch 不再被调用)', async () => {
    const { fetchImpl, calls } = recorder();
    const seen: unknown[] = [];
    const fetchJson = createFetchJsonFor(
      settingsWith({ proxy: { enabled: true, url: 'http://127.0.0.1:7890' } }),
      {
        fetchImpl,
        createProxy: (endpoint) => {
          seen.push(endpoint);
          return async (url) => ({ status: 200, json: async () => ({ through: 'proxy', url }) });
        },
      },
    );
    await expect(fetchJson('https://example.test/x')).resolves.toEqual({
      status: 200,
      body: { through: 'proxy', url: 'https://example.test/x' },
    });
    expect(seen).toEqual([{ host: '127.0.0.1', port: 7890 }]);
    expect(calls).toEqual([]);
  });

  it('代理开启但地址不可用 → 回退直连并告警(不静默)', async () => {
    const { fetchImpl, calls } = recorder();
    const warnings: string[] = [];
    const fetchJson = createFetchJsonFor(
      settingsWith({ proxy: { enabled: true, url: 'socks5://127.0.0.1:1080' } }),
      { fetchImpl, warn: (message) => { warnings.push(message); } },
    );
    await fetchJson('https://example.test/x');
    expect(calls).toHaveLength(1);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('已回退直连');
  });

  it('代理关闭时不告警(地址填了但没启用是正常状态)', async () => {
    const { fetchImpl } = recorder();
    const warnings: string[] = [];
    const fetchJson = createFetchJsonFor(
      settingsWith({ proxy: { enabled: false, url: 'socks5://127.0.0.1:1080' } }),
      { fetchImpl, warn: (message) => { warnings.push(message); } },
    );
    await fetchJson('https://example.test/x');
    expect(warnings).toEqual([]);
  });
});
