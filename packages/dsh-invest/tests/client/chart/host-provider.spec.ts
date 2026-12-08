// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 客户端 `DataProvider` 适配器的单测。
 *
 * 适配器只做三件事:拼 URL、把宿主的 `{bars, asOf}` 映射成 Vela 的 `OHLCV[]`、
 * 把失败码折成一句可读的 reject。所以这里不 mock Vela,只 mock `fetch` —— 适配器
 * 对 `@luxalgo/vela` 的依赖是**纯类型**的,运行期不该拉起整个图表库。
 * @module tests/client/chart/host-provider
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createHostProvider,
  hostVenueSupportsExecution,
  registerHostVenue,
  subscribeHostVenues,
  type FetchLike,
} from '../../../src/client/chart/host-provider.ts';
import { resetSharedMarketStream } from '../../../src/client/chart/market-stream.ts';
import type { MarketStream, MarketStreamQuery } from '../../../src/client/chart/market-stream.ts';
import type { OHLCV } from '@luxalgo/vela';
import { setSessionId } from '../../../src/client/session.ts';
import { VENUES } from '../../../src/host/feed/index.ts';

afterEach(() => {
  // provider 是模块单例,会话持有者也是:不重置会让下一条用例带上上一条的会话。
  setSessionId(undefined);
});

/** 一次 fetch 调用的记录。 */
interface Call {
  url: string;
  init?: { method?: string; headers?: Record<string, string>; body?: string };
}

/** 一次替身响应的内容。 */
interface StubResponse {
  status?: number;
  body?: unknown;
  /** 模拟 5xx 时常见的 HTML 错误页(JSON 解析失败)。 */
  jsonThrows?: boolean;
}

/** 造一个 fetch 替身,并记录调用。 */
function stubFetch(response: StubResponse = {}): { fetchImpl: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const status = response.status ?? 200;
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, ...(init === undefined ? {} : { init }) });
    return {
      ok: status >= 200 && status < 300,
      status,
      async json() {
        if (response.jsonThrows === true) throw new Error('not json');
        return response.body;
      },
    };
  };
  return { fetchImpl, calls };
}

/** 一次成功响应体。 */
const SUCCESS = {
  bars: [{
    time: 1_600_000_000_000,
    open: 1,
    high: 2,
    low: 0.5,
    close: 1.5,
    volume: 100,
  }],
  asOf: 1_700_000_000_000,
};

describe('URL 与查询参数', () => {
  it('打宿主路由,ticker/venue 做 URL 编码,from/to/limit 原样带上', async () => {
    const { fetchImpl, calls } = stubFetch({ body: SUCCESS });
    const provider = createHostProvider('binance', fetchImpl);
    await provider.getBars('BTC/USDT', '60', { from: 1000, to: 2000, limit: 50 });

    expect(calls).toHaveLength(1);
    const url = new URL(calls[0]?.url ?? '', 'http://localhost');
    expect(url.pathname).toBe('/dsh-invest/data/binance/bars');
    expect(url.searchParams.get('ticker')).toBe('BTC/USDT');
    expect(url.searchParams.get('timeframe')).toBe('60');
    expect(url.searchParams.get('from')).toBe('1000');
    expect(url.searchParams.get('to')).toBe('2000');
    expect(url.searchParams.get('limit')).toBe('50');
    expect(calls[0]?.init?.method).toBe('GET');
  });

  it('没给的 from/to 不写进 query,limit 缺省 300', async () => {
    const { fetchImpl, calls } = stubFetch({ body: SUCCESS });
    await createHostProvider('coinbase', fetchImpl).getBars('BTC-USD', '60', {});
    const url = new URL(calls[0]?.url ?? '', 'http://localhost');
    expect(url.pathname).toBe('/dsh-invest/data/coinbase/bars');
    expect(url.searchParams.has('from')).toBe(false);
    expect(url.searchParams.has('to')).toBe(false);
    expect(url.searchParams.get('limit')).toBe('300');
  });

  it('带当前会话的请求头(provider 是模块单例,id 在请求时读)', async () => {
    setSessionId('session-a');
    const { fetchImpl, calls } = stubFetch({ body: SUCCESS });
    await createHostProvider('binance', fetchImpl).getBars('BTCUSDT', '60', {});
    expect(calls[0]?.init?.headers).toEqual({ 'x-dsh-invest-session': 'session-a' });
  });

  it('limit 夹到路由的传输层上限:Vela 的 10001 根深拉不能被 400 拒掉', async () => {
    const { fetchImpl, calls } = stubFetch({ body: SUCCESS });
    await createHostProvider('binance', fetchImpl)
      .getBars('BTCUSDT', '60', { to: 1_600_000_000_000, limit: 10_001 });
    const url = new URL(calls[0]?.url ?? '', 'http://localhost');
    // 路由只接受 1..5000(host/feed 的 MAX_LIMIT);超了就是 bad-args,
    // 表现是"往左拖历史什么都不来"。
    expect(url.searchParams.get('limit')).toBe('5000');
    // 窗口参数原样保留:宿主会用它判定"同一 key 的哪个窗口"。
    expect(url.searchParams.get('to')).toBe('1600000000000');
  });

  it('router 开启时走 /router/history，读 data.bars 的 eventTime', async () => {
    const { fetchImpl, calls } = stubFetch({
      body: {
        ok: true,
        data: { bars: [{ eventTime: 1_600_000_000_000, open: 1, high: 2, low: 0.5, close: 1.5 }] },
        asOf: 1_700_000_000_000,
      },
    });
    const bars = await createHostProvider('binance', fetchImpl, { router: true })
      .getBars('BTCUSDT', '60', { from: 1000, to: 2000, limit: 50 });
    const url = new URL(calls[0]?.url ?? '', 'http://localhost');
    expect(url.pathname).toBe('/dsh-invest/router/history');
    expect(url.searchParams.get('venue')).toBe('binance');
    expect(url.searchParams.get('ticker')).toBe('BTCUSDT');
    expect(url.searchParams.has('instrument')).toBe(false);
    expect(url.searchParams.get('timeframe')).toBe('1h');
    expect(url.searchParams.get('limit')).toBe('50');
    expect(bars[0]?.time).toBe(1_600_000_000_000);
  });

  it('router 开启时扩展时段也走 Router，并带上 session 轴', async () => {
    const { fetchImpl, calls } = stubFetch({
      body: {
        ok: true,
        data: { bars: [{ eventTime: 1_600_000_000_000, open: 1, high: 2, low: 0.5, close: 1.5 }] },
        asOf: 1_700_000_000_000,
      },
    });
    await createHostProvider('binance', fetchImpl, { router: true })
      .getBars('BTCUSDT', '60', { session: 'extended' });
    const url = new URL(calls[0]?.url ?? '', 'http://localhost');
    expect(url.pathname).toBe('/dsh-invest/router/history');
    expect(url.searchParams.get('session')).toBe('extended');
  });

  it('文档登记的结构化身份：裸 ticker + market/type，不再拼 VENUE:MARKET:TICKER', async () => {
    const { fetchImpl, calls } = stubFetch({
      body: { ok: true, data: { bars: [] }, asOf: 1_700_000_000_000 },
    });
    const provider = createHostProvider('tencent', fetchImpl, { router: true });
    provider.noteSymbolFacts('etf:000021', { ticker: '000021', market: 'etf', type: 'equity' });
    await provider.getBars('etf:000021', '1', {});
    const url = new URL(calls[0]?.url ?? '', 'http://localhost');
    expect(url.searchParams.get('venue')).toBe('tencent');
    expect(url.searchParams.get('ticker')).toBe('000021');
    expect(url.searchParams.get('market')).toBe('etf');
    expect(url.searchParams.get('type')).toBe('equity');
    expect(url.searchParams.has('instrument')).toBe(false);
  });

  it('getSymbolInfo 缓存的市场键与类型会随 getBars 带上', async () => {
    const calls: Call[] = [];
    const fetchImpl: FetchLike = async (url) => {
      calls.push({ url });
      const body = new URL(url, 'http://localhost').pathname.endsWith('/symbol')
        ? { ticker: 'BTCUSDT', type: 'crypto', market: 'spot' }
        : { ok: true, data: { bars: SUCCESS.bars }, asOf: SUCCESS.asOf };
      return { ok: true, status: 200, async json() { return body; } };
    };
    const provider = createHostProvider('binance', fetchImpl, { router: true });
    await provider.getSymbolInfo!('BTCUSDT');
    await provider.getBars('BTCUSDT', '60', {});
    const url = new URL(calls[1]?.url ?? '', 'http://localhost');
    expect(url.searchParams.get('market')).toBe('spot');
    expect(url.searchParams.get('type')).toBe('crypto');
  });

  it('limit 不合法时收成至少 1 根(路由不接受 0/负数)', async () => {
    const { fetchImpl, calls } = stubFetch({ body: SUCCESS });
    await createHostProvider('binance', fetchImpl).getBars('BTCUSDT', '60', { limit: 0 });
    expect(new URL(calls[0]?.url ?? '', 'http://localhost').searchParams.get('limit')).toBe('1');
  });
});

describe('成功映射', () => {
  it('把 {bars, asOf} 映射成 OHLCV[],并记住 asOf', async () => {
    const { fetchImpl } = stubFetch({ body: SUCCESS });
    const provider = createHostProvider('binance', fetchImpl);
    expect(provider.lastAsOf()).toBeUndefined();

    const bars = await provider.getBars('BTCUSDT', '60', {});
    expect(bars).toEqual([{
      time: 1_600_000_000_000,
      open: 1,
      high: 2,
      low: 0.5,
      close: 1.5,
      volume: 100,
    }]);
    expect(provider.lastAsOf()).toBe(1_700_000_000_000);
  });

  it('失败的响应不推进 lastAsOf(先映射,后记录)', async () => {
    let call = 0;
    const fetchImpl: FetchLike = async () => {
      call += 1;
      return {
        ok: true,
        status: 200,
        async json() {
          if (call === 1) return SUCCESS;
          // 第二次:asOf 更新了,但一根 bar 的 close 是坏的 —— 整次读取失败。
          return {
            bars: [{ time: 1, open: 1, high: 1, low: 1, close: 'bad' }],
            asOf: 1_900_000_000_000,
          };
        },
      };
    };
    const provider = createHostProvider('binance', fetchImpl);
    await provider.getBars('BTCUSDT', '60', {});
    expect(provider.lastAsOf()).toBe(1_700_000_000_000);
    await expect(provider.getBars('BTCUSDT', '60', {})).rejects.toThrow();
    expect(provider.lastAsOf()).toBe(1_700_000_000_000);
  });

  it('没有 volume 的 bar 不凭空补 0', async () => {
    const { fetchImpl } = stubFetch({
      body: {
        bars: [{ time: 1, open: 1, high: 2, low: 0.5, close: 1.5 }],
        asOf: 1,
      },
    });
    const bars = await createHostProvider('binance', fetchImpl).getBars('BTCUSDT', '60', {});
    expect('volume' in (bars[0] as object)).toBe(false);
  });
});

describe('info', () => {
  it('周期表来自源注册(核心没有静态表)', () => {
    registerHostVenue({ id: 'coinbase', timeframes: ['1', '5', '15', '60', '360', 'D'], maxLimit: 0 });
    const info = createHostProvider('coinbase', stubFetch().fetchImpl).info();
    expect(info.name).toBe('coinbase');
    expect(info.displayName).toBe('coinbase');
    expect(info.supportedTimeframes).toEqual(['1', '5', '15', '60', '360', 'D']);
    // 三项都报"实现了这个方法";某个 venue 到底有没有目录/元数据由宿主回答。
    expect(info.capabilities).toEqual({ enumerate: true, stream: true, symbolInfo: true });
  });

  it('未知 venue 声明空周期表(Vela 仍可注册,只是解析不到)', () => {
    const info = createHostProvider('kraken', stubFetch().fetchImpl).info();
    expect(info.supportedTimeframes).toEqual([]);
  });

  it('插件注册的周期表能被读到,派生源按最长前缀回退', () => {
    registerHostVenue({ id: 'binance', timeframes: ['1', '5', '60', 'D'], maxLimit: 0 });
    const info = createHostProvider('binance', stubFetch().fetchImpl).info();
    expect(info.supportedTimeframes).toEqual(['1', '5', '60', 'D']);
    // `<base>_spot_*` / `<base>_perp_*` 与 base 共用周期表。
    expect(createHostProvider('binance_spot_abc', stubFetch().fetchImpl).info().supportedTimeframes)
      .toEqual(['1', '5', '60', 'D']);
  });

  it('核心不再自带 venue:VENUES 为空(周期表只能来自注册)', () => {
    expect(VENUES).toEqual([]);
  });
});

describe('readSymbols', () => {
  it('沿 nextOffset 读完,映射成 SymbolDescriptor', async () => {
    const calls: string[] = [];
    const fetchImpl: FetchLike = async (url) => {
      calls.push(url);
      const offset = Number(new URL(url, 'http://x').searchParams.get('offset') ?? 0);
      const body = offset === 0
        ? { symbols: [{ ticker: 'BTCUSDT', description: 'BTC / USDT', type: 'crypto' }], nextOffset: 1, asOf: 1 }
        : { symbols: [{ ticker: 'ETHUSDT' }], nextOffset: null, asOf: 1 };
      return { ok: true, status: 200, async json() { return body; } };
    };
    const symbols = await createHostProvider('binance', fetchImpl).readSymbols();
    expect(symbols.map((one) => one.ticker)).toEqual(['BTCUSDT', 'ETHUSDT']);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain('offset=1');
  });

  it('目录行登记结构，Vela 串不用再拆', async () => {
    const fetchImpl: FetchLike = async () => ({
      ok: true,
      status: 200,
      async json() {
        return {
          symbols: [{ ticker: 'BTCUSDT', description: 'BTC / USDT', type: 'crypto', market: 'spot' }],
          nextOffset: null,
          asOf: 1,
        };
      },
    });
    const provider = createHostProvider('binance', fetchImpl);
    await provider.readSymbols();
    expect(provider.instrumentOfSymbol?.('binance:BTCUSDT')).toMatchObject({
      venue: 'binance', market: 'spot', ticker: 'BTCUSDT', type: 'crypto', name: 'BTC / USDT',
    });
    expect(provider.instrumentOfSymbol?.('binance:NOPE')).toBeUndefined();
  });

  it('同一实例只读一次,失败不记', async () => {
    let attempt = 0;
    const fetchImpl: FetchLike = async () => {
      attempt += 1;
      if (attempt === 1) return { ok: false, status: 502, async json() { return { code: 'upstream-error', message: 'x' }; } };
      return { ok: true, status: 200, async json() { return { symbols: [{ ticker: 'A' }], asOf: 1 }; } };
    };
    const provider = createHostProvider('binance', fetchImpl);
    await expect(provider.readSymbols()).rejects.toThrow(/upstream-error/);
    await expect(provider.readSymbols()).resolves.toHaveLength(1);
    await expect(provider.readSymbols()).resolves.toHaveLength(1);
    expect(attempt).toBe(2);
  });
});

describe('getBarsProgressive', () => {
  /** 一页 bar。 */
  function page(times: number[]): unknown {
    return {
      bars: times.map((time) => ({ time, open: 1, high: 2, low: 0.5, close: 1.5 })),
      asOf: 1,
    };
  }

  it('先给最新一页,再往里补;每批都是累计快照', async () => {
    const calls: string[] = [];
    const fetchImpl: FetchLike = async (url) => {
      calls.push(url);
      // 第一页(最新)两根,第二页(更老)两根 —— 宿主/交易所的短页是合法响应。
      return {
        ok: true,
        status: 200,
        json: async () => (calls.length === 1 ? page([2_000, 3_000]) : page([0, 1_000])),
      };
    };
    const provider = createHostProvider('binance', fetchImpl);
    const batches: OHLCV[][] = [];
    const final = await provider.getBarsProgressive!(
      'BTCUSDT',
      '1',
      { to: 3_000, limit: 4 },
      (bars) => { batches.push(bars); },
    );

    expect(calls[0]).toContain('to=3000');
    expect(calls[1]).toContain('to=1999');
    expect(batches.map((bars) => bars.map((bar) => bar.time))).toEqual([
      [2_000, 3_000],
      [0, 1_000, 2_000, 3_000],
    ]);
    expect(final.map((bar) => bar.time)).toEqual([0, 1_000, 2_000, 3_000]);
  });

  it('先画后补:第一枪只要盘上的 partial,随后整页把洞补上', async () => {
    const calls: string[] = [];
    const routerPage = (times: number[]) => ({
      ok: true,
      asOf: 1,
      data: { bars: times.map((time) => ({ time, open: 1, high: 2, low: 0.5, close: 1.5 })) },
    });
    const fetchImpl: FetchLike = async (url) => {
      calls.push(url);
      const partial = new URL(url, 'http://x').searchParams.get('partial') === '1';
      // 盘上那份带洞（只有 2_000）；随后整页把 1_000 也补回来。
      const body = partial ? routerPage([2_000]) : routerPage([1_000, 2_000, 3_000]);
      return { ok: true, status: 200, json: async () => body };
    };
    const provider = createHostProvider('binance', fetchImpl, { router: true });
    const batches: OHLCV[][] = [];
    const final = await provider.getBarsProgressive!(
      'BTCUSDT',
      '1',
      { to: 3_000, limit: 4 },
      (bars) => { batches.push(bars); },
    );

    expect(calls[0]).toContain('partial=1');
    expect(calls[1]).not.toContain('partial=1');
    // 第一屏先画盘上那根；随后两批都是修好之后的累计快照。
    expect(batches[0]?.map((bar) => bar.time)).toEqual([2_000]);
    expect(final.map((bar) => bar.time)).toEqual([1_000, 2_000, 3_000]);
  });

  it('signal 中止:用已确认的部分落定,不再拉下一页', async () => {
    let calls = 0;
    const controller = new AbortController();
    const fetchImpl: FetchLike = async () => {
      calls += 1;
      return { ok: true, status: 200, json: async () => page([2_000, 3_000]) };
    };
    const provider = createHostProvider('binance', fetchImpl);
    const final = await provider.getBarsProgressive!(
      'BTCUSDT',
      '1',
      { to: 3_000, limit: 10 },
      () => { controller.abort(); },
      { signal: controller.signal },
    );
    expect(calls).toBe(1);
    expect(final.map((bar) => bar.time)).toEqual([2_000, 3_000]);
  });

  it('空页即停(上游不再往回给)', async () => {
    let calls = 0;
    const fetchImpl: FetchLike = async () => {
      calls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => (calls === 1 ? page([3_000]) : { bars: [], asOf: 1 }),
      };
    };
    const provider = createHostProvider('binance', fetchImpl);
    const final = await provider.getBarsProgressive!('BTCUSDT', '1', { limit: 5 }, () => {});
    expect(calls).toBe(2);
    expect(final.map((bar) => bar.time)).toEqual([3_000]);
  });
});

describe('venue 周期表', () => {
  it('源声明不供的周期 → DataUnavailableError（带最近的可用档位），且不请求路由', async () => {
    registerHostVenue({ id: 'interval-test', timeframes: ['60', '240', 'D'], maxLimit: 0 });
    const { fetchImpl, calls } = stubFetch({ body: SUCCESS });
    const provider = createHostProvider('interval-test', fetchImpl);

    await expect(provider.getBars('X', '15', {})).rejects.toMatchObject({
      name: 'DataUnavailableError',
      reason: 'timeframe',
      symbol: 'interval-test:X',
      timeframe: '15',
      finest: '60',
      default: '60',
    });
    expect(calls).toHaveLength(0);

    await provider.getBars('X', 'D', {});
    expect(calls).toHaveLength(1);
  });

  it('没有 venue 元数据时 fail open：不拦周期，交给宿主报错', async () => {
    const { fetchImpl, calls } = stubFetch({ body: SUCCESS });
    await createHostProvider('no-meta-test', fetchImpl).getBars('X', '15', {});
    expect(calls).toHaveLength(1);
  });
});

describe('getSymbolInfo / resolveSymbolIcon / getCalendar / configure', () => {
  it('getSymbolInfo:URL、字段与 pricescale 都来自宿主', async () => {
    const { fetchImpl, calls } = stubFetch({
      body: { ticker: 'BTCUSDT', description: 'BTC / USDT', type: 'crypto', mintick: 0.01 },
    });
    // 独立 id：模块级的 venue 元数据表跨用例保留，用 binance 会读到别的用例登记的表。
    const info = await createHostProvider('symbol-fields-test', fetchImpl).getSymbolInfo!('BTCUSDT');
    const url = new URL(calls[0]?.url ?? '', 'http://localhost');
    expect(url.pathname).toBe('/dsh-invest/data/symbol-fields-test/symbol');
    expect(url.searchParams.get('ticker')).toBe('BTCUSDT');
    expect(info).toEqual({
      ticker: 'BTCUSDT',
      tickerid: 'symbol-fields-test:BTCUSDT',
      prefix: 'symbol-fields-test',
      description: 'BTC / USDT',
      type: 'crypto',
      basecurrency: 'BTC',
      currency: 'USDT',
      timezone: 'Etc/UTC',
      session: '24x7',
      mintick: 0.01,
      pricescale: 100,
    });
  });

  it('getSymbolInfo：结构化 base/quote 优先于描述里的写法', async () => {
    const { fetchImpl } = stubFetch({
      // 描述故意写成不含分隔符的写法：只有结构化字段能给出正确的 base/quote。
      body: { ticker: 'BTCUSDT', description: 'WRONG DESCRIPTION', base: 'BTC', quote: 'USDT' },
    });
    const info = await createHostProvider('symbol-base-test', fetchImpl).getSymbolInfo!('BTCUSDT');
    expect(info).toMatchObject({ basecurrency: 'BTC', currency: 'USDT' });
  });

  it('getSymbolInfo：没有结构化字段时仍从描述/ticker 兜底', async () => {
    const { fetchImpl } = stubFetch({
      body: { ticker: 'ETHBTC', description: 'ETH / BTC' },
    });
    const info = await createHostProvider('symbol-fallback-test', fetchImpl).getSymbolInfo!('ETHBTC');
    expect(info).toMatchObject({ basecurrency: 'ETH', currency: 'BTC' });
  });

  it('getSymbolInfo:按 venue 声明的市场键拆 ticker，市场显式随请求传', async () => {
    registerHostVenue({
      id: 'tencent-qualified-test',
      timeframes: ['D', 'W', 'M'],
      maxLimit: 0,
      markets: [{ family: 'stock' }, { family: 'etf' }],
    });
    const { fetchImpl, calls } = stubFetch({
      body: { ticker: '000002', description: '万  科Ａ', type: 'stock', mintick: 0.01 },
    });
    const info = await createHostProvider('tencent-qualified-test', fetchImpl).getSymbolInfo!('stock:000002');
    const url = new URL(calls[0]?.url ?? '', 'http://localhost');
    expect(url.searchParams.get('ticker')).toBe('000002');
    expect(url.searchParams.get('market')).toBe('stock');
    expect(info).toMatchObject({
      ticker: '000002',
      tickerid: 'tencent-qualified-test:000002',
      description: '万  科Ａ',
      type: 'stock',
    });
  });

  it('getSymbolInfo:控制器登记的结构化事实优先于拆串', async () => {
    const { fetchImpl, calls } = stubFetch({
      body: { ticker: '000002', description: '万  科Ａ', type: 'stock' },
    });
    const provider = createHostProvider('tencent-facts-test', fetchImpl);
    provider.noteSymbolFacts('stock:000002', { ticker: '000002', market: 'stock' });
    const info = await provider.getSymbolInfo!('stock:000002');
    const url = new URL(calls[0]?.url ?? '', 'http://localhost');
    expect(url.searchParams.get('ticker')).toBe('000002');
    expect(url.searchParams.get('market')).toBe('stock');
    expect(info).toMatchObject({ description: '万  科Ａ' });
  });

  it('getSymbolInfo:控制器登记的名字优先于宿主描述', async () => {
    // 同一只票在不同源的目录名口径不一(腾讯 300223 叫「君正股份」)。用户加入时
    // 记下的名字跟着自选条目一路带进图表,不该被另一次目录查询改掉。
    const { fetchImpl } = stubFetch({
      body: { ticker: '300223', description: '君正股份', type: 'stock' },
    });
    const provider = createHostProvider('tencent-name-test', fetchImpl);
    provider.noteSymbolFacts('300223', { ticker: '300223', name: '北京君正' });
    const info = await provider.getSymbolInfo!('300223');
    expect(info).toMatchObject({ description: '北京君正' });
  });

  it('getSymbolInfo:交易对自带的冒号不算市场段', async () => {
    registerHostVenue({
      id: 'ccxt-test',
      timeframes: ['60'],
      maxLimit: 0,
      markets: [{ family: 'spot' }],
    });
    const { fetchImpl, calls } = stubFetch({ body: { ticker: 'BTC/USDT:USDT', type: 'crypto' } });
    await createHostProvider('ccxt-test', fetchImpl).getSymbolInfo!('BTC/USDT:USDT');
    const url = new URL(calls[0]?.url ?? '', 'http://localhost');
    expect(url.searchParams.get('ticker')).toBe('BTC/USDT:USDT');
    expect(url.searchParams.get('market')).toBeNull();
  });

  it('getSymbolInfo:预测市场不强制隐藏成交量；周期表按 venue 声明排好序', async () => {
    registerHostVenue({
      id: 'prediction-test',
      timeframes: ['240', '60', 'D', 'W', 'M'],
      maxLimit: 0,
      markets: [{ family: 'prediction' }],
    });
    const { fetchImpl } = stubFetch({
      body: { ticker: '559652', description: 'Will X happen? · Yes', type: 'prediction', mintick: 0.001 },
    });
    const info = await createHostProvider('prediction-test', fetchImpl).getSymbolInfo!('559652');
    expect(info).toMatchObject({
      type: 'prediction',
      pricescale: 1000,
      timeframes: { finest: '60', list: ['60', '240', 'D', 'W', 'M'] },
    });
    expect(info).not.toHaveProperty('volume');
  });

  it('getSymbolInfo:目录行说 prediction 就够了（venue 元数据可以晚到，成交量不按家族隐藏）', async () => {
    const { fetchImpl } = stubFetch({
      body: { ticker: 'KXTEST', description: 'Will Y happen? · No', type: 'prediction' },
    });
    const info = await createHostProvider('type-only-test', fetchImpl).getSymbolInfo!('KXTEST');
    expect(info).toMatchObject({ type: 'prediction' });
    expect(info).not.toHaveProperty('volume');
    expect(info).not.toHaveProperty('timeframes');
  });

  it('getSymbolInfo:宿主不认识这个标的(404)→ undefined,让引擎兜底', async () => {
    const { fetchImpl } = stubFetch({ status: 404, body: { code: 'not-covered', message: '没有这个标的' } });
    await expect(createHostProvider('binance', fetchImpl).getSymbolInfo!('NOPE'))
      .resolves.toBeUndefined();
  });

  it('getSymbolInfo:其它失败照常 reject;没有 mintick 就不猜精度', async () => {
    const { fetchImpl } = stubFetch({ status: 502, body: { code: 'upstream-error', message: '上游挂了' } });
    await expect(createHostProvider('binance', fetchImpl).getSymbolInfo!('BTCUSDT'))
      .rejects.toThrow(/upstream-error/);

    const bare = stubFetch({ body: { ticker: 'SHIBUSDT', description: 'SHIB / USDT', type: 'crypto' } });
    const info = await createHostProvider('binance', bare.fetchImpl).getSymbolInfo!('SHIBUSDT');
    expect(info).not.toHaveProperty('mintick');
    expect(info).not.toHaveProperty('pricescale');
  });

  it('resolveSymbolIcon:从描述/ ticker 推 base,按 venue 模板渲染', () => {
    registerHostVenue({
      id: 'binance',
      timeframes: [],
      maxLimit: 0,
      symbolIcon: 'https://crypto-icons.ledger.com/{base}.png',
    });
    const provider = createHostProvider('binance', stubFetch().fetchImpl);
    expect(provider.resolveSymbolIcon!({ ticker: 'BTCUSDT', description: 'BTC / USDT' }))
      .toBe('https://crypto-icons.ledger.com/BTC.png');
    expect(provider.resolveSymbolIcon!({ ticker: 'BTC', description: 'BTC / USD Perpetual' }))
      .toBe('https://crypto-icons.ledger.com/BTC.png');
    // 没有描述时从 ticker 剥计价后缀。
    expect(provider.resolveSymbolIcon!({ ticker: 'ETHUSDT' }))
      .toBe('https://crypto-icons.ledger.com/ETH.png');
  });

  it('getCalendar:打 /calendar 并原样映射窗口', async () => {
    const { fetchImpl, calls } = stubFetch({ body: { windows: [[1_000, 2_000]] } });
    const provider = createHostProvider('binance', fetchImpl);
    await expect(provider.getCalendar!('BTCUSDT', { from: 1_000, to: 2_000, session: 'regular' }))
      .resolves.toEqual([[1_000, 2_000]]);
    expect(new URL(calls[0]!.url, 'http://localhost').pathname).toBe('/dsh-invest/data/binance/calendar');
  });

  it('configure 是空操作(凭据/代理都在宿主)', () => {
    const provider = createHostProvider('binance', stubFetch().fetchImpl);
    expect(() => provider.configure!({ apiKey: 'x' })).not.toThrow();
  });
});

describe('subscribe', () => {
  /** 一条可控的推送替身。 */
  class FakeStream implements MarketStream {
    readonly subs = new Map<string, { query: MarketStreamQuery; onBar: (bar: OHLCV) => void; onError?: (code: string, message: string) => void }>();
    private readonly listeners = new Set<(connected: boolean) => void>();
    connected = false;
    private nextId = 0;

    subscribe(
      query: MarketStreamQuery,
      onBar: (bar: OHLCV) => void,
      onError?: (code: string, message: string) => void,
    ): () => void {
      const id = `s${++this.nextId}`;
      this.subs.set(id, { query, onBar, ...(onError === undefined ? {} : { onError }) });
      return () => { this.subs.delete(id); };
    }

    subscribeBook(): () => void {
      return () => {};
    }

    subscribeTicker(): () => void {
      return () => {};
    }

    subscribeTrades(): () => void {
      return () => {};
    }

    subscribeMarkPrice(): () => void { return () => {}; }
    subscribeFundingRate(): () => void { return () => {}; }
    subscribeLiquidations(): () => void { return () => {}; }
    subscribeBidsAsks(): () => void { return () => {}; }
    subscribeBalance(): () => void { return () => {}; }
    subscribeOrders(): () => void { return () => {}; }
    subscribePositions(): () => void { return () => {}; }
    subscribeMyTrades(): () => void { return () => {}; }

    onStatus(callback: (connected: boolean) => void): () => void {
      this.listeners.add(callback);
      callback(this.connected);
      return () => { this.listeners.delete(callback); };
    }

    get connectedNow(): boolean {
      return this.connected;
    }

    setConnected(connected: boolean): void {
      this.connected = connected;
      for (const listener of [...this.listeners]) listener(connected);
    }

    push(bar: OHLCV, id = 's1'): void {
      this.subs.get(id)?.onBar(bar);
    }

    fail(code: string, message: string, id = 's1'): void {
      this.subs.get(id)?.onError?.(code, message);
    }

    dispose(): void {}
  }

  /** 刷干净微任务(轮询是 async 的)。 */
  async function flush(): Promise<void> {
    for (let index = 0; index < 4; index += 1) await Promise.resolve();
  }

  it('连不上就轮询;连上后停轮询,bar 交给 onBar', async () => {
    vi.useFakeTimers();
    try {
      const { fetchImpl, calls } = stubFetch({ body: SUCCESS });
      const stream = new FakeStream();
      const provider = createHostProvider('binance', fetchImpl, { stream });
      const bars: OHLCV[] = [];
      const off = provider.subscribe!('BTCUSDT', '1', (bar) => { bars.push(bar); });
      await flush();
      // 断开状态:先等 WS 的连接宽限，再轮询一次(limit 2)。
      expect(calls).toHaveLength(0);
      vi.advanceTimersByTime(800);
      await flush();
      expect(calls).toHaveLength(1);
      expect(new URL(calls[0]?.url ?? '', 'http://localhost').searchParams.get('limit')).toBe('2');
      expect(bars).toHaveLength(1);

      stream.setConnected(true);
      vi.advanceTimersByTime(10_000);
      await flush();
      expect(calls).toHaveLength(1);
      expect(stream.subs.size).toBe(1);
      // Vela 的 `1` 要翻成契约的 `1m` 才进 Hub。
      expect([...stream.subs.values()][0]!.query.timeframe).toBe('1m');

      stream.push({ time: 2, open: 1, high: 2, low: 0.5, close: 2 });
      expect(bars).toHaveLength(2);

      off();
      expect(stream.subs.size).toBe(0);
      vi.advanceTimersByTime(10_000);
      await flush();
      expect(calls).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('Hub 的 family/contract 从 markets/defaultMarket 推导（不是 marketType）', async () => {
    registerHostVenue({
      id: 'merged-test-venue',
      timeframes: ['60'],
      maxLimit: 0,
      // 多个市场:粗声明 marketType 只能给一个,键才能区分。
      markets: [{ family: 'spot' }, { family: 'perp', contract: { margin: 'linear', settle: 'USDT' } }],
      defaultMarket: 'linear-usdt',
      marketType: 'spot',
    });
    const stream = new FakeStream();
    stream.connected = true;
    const provider = createHostProvider('merged-test-venue', stubFetch({ body: SUCCESS }).fetchImpl, { stream });
    const off = provider.subscribe!('BTCUSDT.P', '60', () => {});
    const query = [...stream.subs.values()][0]!.query;
    expect(query.timeframe).toBe('1h');
    expect(query.family).toBe('perp');
    expect(query.contract).toEqual({ margin: 'linear', settle: 'USDT' });
    off();
  });

  it('订阅的市场身份先看文档登记的事实，再退回 venue 默认市场', async () => {
    registerHostVenue({
      id: 'facts-venue',
      timeframes: ['60'],
      maxLimit: 0,
      markets: [{ family: 'spot' }, { family: 'perp', contract: { margin: 'linear', settle: 'USDT' } }],
      defaultMarket: 'spot',
    });
    const stream = new FakeStream();
    stream.connected = true;
    const provider = createHostProvider('facts-venue', stubFetch({ body: SUCCESS }).fetchImpl, { stream });
    provider.noteSymbolFacts('BTCUSDT', { ticker: 'BTCUSDT', market: 'linear-usdt', type: 'crypto' });
    const off = provider.subscribe!('BTCUSDT', '60', () => {});
    const query = [...stream.subs.values()][0]!.query;
    expect(query.family).toBe('perp');
    expect(query.contract).toEqual({ margin: 'linear', settle: 'USDT' });
    off();
  });

  it('宿主拒绝这条订阅 → 先把轮询顶上来', async () => {
    vi.useFakeTimers();
    try {
      const { fetchImpl, calls } = stubFetch({ body: SUCCESS });
      const stream = new FakeStream();
      stream.connected = true; // 连接是通的,只是这条源不支持推送
      const provider = createHostProvider('myapi', fetchImpl, { stream });
      const bars: OHLCV[] = [];
      const off = provider.subscribe!('X', '60', (bar) => { bars.push(bar); });
      await flush();
      expect(calls).toHaveLength(0);
      stream.fail('not-covered', '不提供推送');
      await flush();
      expect(calls).toHaveLength(1);
      expect(bars).toHaveLength(1);
      off();
    } finally {
      vi.useRealTimers();
    }
  });
  it('订阅时把 session 带进推送查询（客户端订阅帧据此区分 regular/extended）', () => {
    const stream = new FakeStream();
    stream.connected = true;
    const provider = createHostProvider('binance', stubFetch({ body: SUCCESS }).fetchImpl, { stream });
    const off = provider.subscribe!('BTCUSDT', '1', () => {}, { session: 'extended' });
    expect([...stream.subs.values()][0]!.query.session).toBe('extended');
    off();
  });

  it('没有 mux 端口时不开旧 Hub 连接（两个 venue 共用空端口）', () => {
    resetSharedMarketStream();
    const constructed: string[] = [];
    class CountingSocket {
      constructor(readonly url: string) { constructed.push(url); }
      addEventListener(): void {}
      send(): void {}
      close(): void {}
    }
    const original = (globalThis as { WebSocket?: unknown }).WebSocket;
    (globalThis as { WebSocket?: unknown }).WebSocket = CountingSocket;
    try {
      for (const id of ['shared-a', 'shared-b']) {
        registerHostVenue({
          id,
          timeframes: ['1'],
          maxLimit: 0,
          capabilities: { enumerate: true, stream: true, symbolInfo: true },
        });
      }
      const first = createHostProvider('shared-a', stubFetch({ body: SUCCESS }).fetchImpl);
      const second = createHostProvider('shared-b', stubFetch({ body: SUCCESS }).fetchImpl);
      const offFirst = first.subscribe!('X', '1', () => {});
      const offSecond = second.subscribe!('Y', '1', () => {});
      // W7 之后页面没有第二条行情 socket；没有 mux 端口就只留空实现。
      expect(constructed).toHaveLength(0);
      offFirst();
      offSecond();
    } finally {
      (globalThis as { WebSocket?: unknown }).WebSocket = original;
      resetSharedMarketStream();
    }
  });
});

describe('失败映射', () => {
  it('非 2xx 时把 {code,message} 拼进 reject 的 message', async () => {
    const { fetchImpl } = stubFetch({
      status: 404,
      body: { code: 'not-covered', message: '没有这个 venue。' },
    });
    const provider = createHostProvider('kraken', fetchImpl);
    await expect(provider.getBars('BTCUSDT', '60', {}))
      .rejects.toThrow('not-covered: 没有这个 venue。');
    expect(provider.lastAsOf()).toBeUndefined();
  });

  it('429 同样带 code', async () => {
    const { fetchImpl } = stubFetch({ status: 429, body: { code: 'rate-limited', message: '太快了' } });
    await expect(createHostProvider('binance', fetchImpl).getBars('BTCUSDT', '60', {}))
      .rejects.toThrow(/rate-limited/);
  });

  it('响应体不是 JSON 时仍给出可读的 HTTP 状态', async () => {
    const { fetchImpl } = stubFetch({ status: 500, jsonThrows: true });
    await expect(createHostProvider('binance', fetchImpl).getBars('BTCUSDT', '60', {}))
      .rejects.toThrow(/HTTP 500/);
  });

  it('响应体缺 message 时用 HTTP 状态补一句', async () => {
    const { fetchImpl } = stubFetch({ status: 429, body: { code: 'rate-limited' } });
    await expect(createHostProvider('binance', fetchImpl).getBars('BTCUSDT', '60', {}))
      .rejects.toThrow('rate-limited: HTTP 429');
  });

  it('网络 reject 原样露出,fetch 层不吞', async () => {
    const { fetchImpl } = stubFetch({ body: SUCCESS });
    const failing: FetchLike = async () => { throw new Error('offline'); };
    await expect(createHostProvider('binance', fetchImpl).getBars('BTCUSDT', '60', {}))
      .resolves.toBeDefined();
    await expect(createHostProvider('binance', failing).getBars('BTCUSDT', '60', {}))
      .rejects.toThrow('offline');
  });

  it('成功响应形状不符时逐项报错', async () => {
    const cases: unknown[] = [
      null,
      {},
      { bars: [], asOf: 'someday' },
      { bars: [1], asOf: 1 },
      { bars: [{ time: 1, open: 1, high: 1, low: 1, close: 'x' }], asOf: 1 },
      { bars: [{ time: 1, open: 1, high: 1, low: 1 }], asOf: 1 },
    ];
    for (const body of cases) {
      const { fetchImpl } = stubFetch({ body });
      await expect(createHostProvider('binance', fetchImpl).getBars('BTCUSDT', '60', {}))
        .rejects.toThrow();
    }
  });
});

describe('缺省 fetch', () => {
  it('不传 fetchImpl 时用全局 fetch', async () => {
    const original = globalThis.fetch;
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      status: 200,
      json: async () => SUCCESS,
    }));
    try {
      const bars = await createHostProvider('binance').getBars('BTCUSDT', '60', {});
      expect(bars).toHaveLength(1);
    } finally {
      vi.stubGlobal('fetch', original);
    }
  });
});

describe('插件 venue 的周期表', () => {
  it('后注册的周期表能被 info() 读到', () => {
    registerHostVenue({ id: 'tencent-test', timeframes: ['1', 'D'], maxLimit: 0 });
    const info = createHostProvider('tencent-test', stubFetch().fetchImpl).info();
    expect(info.supportedTimeframes).toEqual(['1', 'D']);
  });

  it('后登记覆盖先生效(同一 venue 以最后一次注册为准)', () => {
    registerHostVenue({ id: 'coinbase', timeframes: ['D'], maxLimit: 0 });
    const info = createHostProvider('coinbase', stubFetch().fetchImpl).info();
    expect(info.supportedTimeframes).toEqual(['D']);
  });
});

describe('venue 元数据：能力、时钟、日历、图标', () => {
  it('info() 读整份元数据；没有元数据时保持今天的全 true', () => {
    registerHostVenue({
      id: 'meta-test',
      timeframes: ['1', 'D'],
      maxLimit: 100,
      capabilities: { enumerate: false, stream: true, symbolInfo: true },
    });
    const provider = createHostProvider('meta-test');
    expect(provider.info().supportedTimeframes).toEqual(['1', 'D']);
    expect(provider.info().capabilities).toEqual({ enumerate: false, stream: true, symbolInfo: true });

    const unknown = createHostProvider('unknown-meta-test');
    expect(unknown.info().capabilities).toEqual({ enumerate: true, stream: true, symbolInfo: true });
    expect(unknown.info().supportedTimeframes).toEqual([]);
  });

  it('getBars / getBarsProgressive 透传 session', async () => {
    const { fetchImpl, calls } = stubFetch({ body: SUCCESS });
    const provider = createHostProvider('session-test', fetchImpl);
    await provider.getBars('BTCUSDT', '60', { session: 'extended' });
    expect(new URL(calls[0]!.url, 'http://localhost').searchParams.get('session')).toBe('extended');

    await provider.getBars('BTCUSDT', '60', { session: 'nonsense' });
    expect(new URL(calls[1]!.url, 'http://localhost').searchParams.has('session')).toBe(false);

    await provider.getBarsProgressive?.('BTCUSDT', '60', { limit: 1, session: 'extended' }, () => {});
    expect(new URL(calls[2]!.url, 'http://localhost').searchParams.get('session')).toBe('extended');
  });

  it('getSymbolInfo 把 clock 映射成 Vela 的 timezone/session/session_extended', async () => {
    const { fetchImpl } = stubFetch({
      body: {
        ticker: '600519',
        clock: {
          timezone: 'Asia/Shanghai',
          sessions: [{ open: '09:30', close: '11:30' }, { open: '13:00', close: '15:00' }],
        },
      },
    });
    const info = await createHostProvider('clock-test', fetchImpl).getSymbolInfo!('600519');
    expect(info).toMatchObject({
      ticker: '600519',
      timezone: 'Asia/Shanghai',
      session: '0930-1500',
      session_extended: '0930-1500',
    });
  });

  it('没有 clock 时回退 Etc/UTC + 24x7，且不给 session_extended', async () => {
    const { fetchImpl } = stubFetch({ body: { ticker: 'BTCUSDT' } });
    const info = await createHostProvider('no-clock-test', fetchImpl).getSymbolInfo!('BTCUSDT');
    expect(info).toMatchObject({ timezone: 'Etc/UTC', session: '24x7' });
    expect(info).not.toHaveProperty('session_extended');
  });

  it('capabilities.symbolInfo=false 且没有 clock：不发请求、返回 undefined', async () => {
    registerHostVenue({
      id: 'no-symbol-test',
      timeframes: ['D'],
      maxLimit: 0,
      capabilities: { enumerate: false, stream: true, symbolInfo: false },
    });
    const { fetchImpl, calls } = stubFetch({ body: { ticker: 'X' } });
    const info = await createHostProvider('no-symbol-test', fetchImpl).getSymbolInfo!('X');
    expect(info).toBeUndefined();
    expect(calls).toHaveLength(0);
  });

  it('capabilities.symbolInfo=false 但有时钟：合成最小 SymbolInfo，仍不发请求', async () => {
    registerHostVenue({
      id: 'clock-only-test',
      timeframes: ['D'],
      maxLimit: 0,
      clock: {
        timezone: 'Asia/Shanghai',
        sessions: [{ open: '09:30', close: '15:00' }],
      },
      capabilities: { enumerate: false, stream: true, symbolInfo: false },
    });
    const { fetchImpl, calls } = stubFetch({ body: { ticker: 'X' } });
    const info = await createHostProvider('clock-only-test', fetchImpl).getSymbolInfo!('700.HK');
    expect(info).toMatchObject({
      ticker: '700.HK',
      tickerid: 'clock-only-test:700.HK',
      timezone: 'Asia/Shanghai',
      session: '0930-1500',
      session_extended: '0930-1500',
    });
    expect(calls).toHaveLength(0);
  });

  it('getSymbolInfo 遇到 404 且元数据有时钟：回退到合成路径', async () => {
    registerHostVenue({
      id: 'fallback-clock-test',
      timeframes: ['D'],
      maxLimit: 0,
      clock: {
        timezone: 'Asia/Shanghai',
        sessions: [{ open: '09:30', close: '15:00' }],
      },
    });
    const { fetchImpl } = stubFetch({ status: 404, body: { code: 'not-covered', message: 'nope' } });
    const info = await createHostProvider('fallback-clock-test', fetchImpl).getSymbolInfo!('X');
    expect(info).toMatchObject({ session: '0930-1500', timezone: 'Asia/Shanghai' });
  });

  it('getCalendar 打 /calendar 并映射 windows', async () => {
    const { fetchImpl, calls } = stubFetch({ body: { windows: [[1, 2], [3, 4]] } });
    const windows = await createHostProvider('cal-test', fetchImpl).getCalendar?.('600519', {
      from: 10,
      to: 20,
      session: 'regular',
    });
    const url = new URL(calls[0]!.url, 'http://localhost');
    expect(url.pathname).toBe('/dsh-invest/data/cal-test/calendar');
    expect(url.searchParams.get('ticker')).toBe('600519');
    expect(url.searchParams.get('from')).toBe('10');
    expect(url.searchParams.get('to')).toBe('20');
    expect(url.searchParams.get('session')).toBe('regular');
    expect(windows).toEqual([[1, 2], [3, 4]]);
  });

  it('resolveSymbolIcon 用模板；没有模板时 undefined', () => {
    registerHostVenue({
      id: 'icon-test',
      timeframes: ['D'],
      maxLimit: 0,
      symbolIcon: 'https://icons.test/{base}.png?t={ticker}',
    });
    expect(createHostProvider('icon-test').resolveSymbolIcon?.({ ticker: 'BTCUSDT' }))
      .toBe('https://icons.test/BTC.png?t=BTCUSDT');
    expect(createHostProvider('no-icon-test').resolveSymbolIcon?.({ ticker: 'BTCUSDT' }))
      .toBeUndefined();
  });

  it('noteInstrument:无模板的股票头像用结构化区域，不拿 ticker 拼 ST', () => {
    registerHostVenue({ id: 'stock-mark-test', timeframes: [], maxLimit: 0 });
    const provider = createHostProvider('stock-mark-test');
    provider.noteInstrument?.('stock-mark-test:600519', {
      venue: 'stock-mark-test', market: 'stock', ticker: '600519', region: 'cn', type: 'equity',
    });
    const icon = provider.resolveSymbolIcon?.('stock-mark-test:600519');
    expect(icon).toContain('data:image/svg+xml');
    const svg = decodeURIComponent(icon!);
    expect(svg).toContain('>A<');
    expect(svg).not.toContain('>ST<');
  });

  it('noteInstrument 不会盖掉 venue 的真 logo 模板', () => {
    registerHostVenue({
      id: 'logo-stock-test',
      timeframes: [],
      maxLimit: 0,
      symbolIcon: 'https://icons.test/{ticker}.png',
    });
    const provider = createHostProvider('logo-stock-test');
    provider.noteInstrument?.('logo-stock-test:AAPL', {
      venue: 'logo-stock-test', ticker: 'AAPL', region: 'us', type: 'equity',
    });
    expect(provider.resolveSymbolIcon?.('logo-stock-test:AAPL'))
      .toBe('https://icons.test/AAPL.png');
  });
});

describe('ProviderInfo 的展示名与 requiresApiKey', () => {
  it('按登记 locale 选 displayName；requiresApiKey 透传', () => {
    registerHostVenue({
      id: 'display-test',
      timeframes: [],
      maxLimit: 0,
      displayName: { zh: '腾讯行情', en: 'Tencent Finance' },
      requiresApiKey: true,
    }, 'en');
    const info = createHostProvider('display-test').info();
    expect(info.displayName).toBe('Tencent Finance');
    expect(info.requiresApiKey).toBe(true);

    registerHostVenue({
      id: 'display-zh-test',
      timeframes: [],
      maxLimit: 0,
      displayName: { zh: '腾讯行情', en: 'Tencent Finance' },
    }, 'zh');
    expect(createHostProvider('display-zh-test').info().displayName).toBe('腾讯行情');
    expect(createHostProvider('display-zh-test').info().requiresApiKey).toBeUndefined();
  });
});

describe('capabilitiesFor 的逐标的缓存', () => {
  it('getSymbolInfo 前回退 venue 级；之后返回 /symbol 里的逐标的声明', async () => {
    registerHostVenue({
      id: 'caps-test',
      timeframes: ['D'],
      maxLimit: 0,
      capabilities: { enumerate: true, stream: true, symbolInfo: true },
    });
    const { fetchImpl } = stubFetch({
      body: {
        ticker: 'X',
        capabilities: { enumerate: false, stream: true, symbolInfo: true },
      },
    });
    const provider = createHostProvider('caps-test', fetchImpl);
    expect(provider.capabilitiesFor!('X')).toEqual({ enumerate: true, stream: true, symbolInfo: true });
    await provider.getSymbolInfo!('X');
    expect(provider.capabilitiesFor!('X')).toEqual({ enumerate: false, stream: true, symbolInfo: true });
  });
});

describe('venue 能力与元数据通知', () => {
  it('没有 caps（旧宿主）时放行下单能力；caps 声明了 execution 才算能下单', () => {
    registerHostVenue({ id: 'data-only', timeframes: ['D'], maxLimit: 0, caps: { history: { markets: ['spot'], timeframes: ['1d'], pageSize: 100, adjust: ['none'] } } });
    expect(hostVenueSupportsExecution('data-only')).toBe(false);

    registerHostVenue({
      id: 'tradeable',
      timeframes: ['D'],
      maxLimit: 0,
      caps: { execution: { modes: ['paper'], markets: ['spot'], methods: ['createOrder'] } },
    });
    expect(hostVenueSupportsExecution('tradeable')).toBe(true);
    // 没登记过（或旧投影里没有 caps）时保持旧行为。
    expect(hostVenueSupportsExecution('unknown')).toBe(true);
  });

  it('每次登记都通知订阅者；退订后不再通知', () => {
    const listener = vi.fn();
    const off = subscribeHostVenues(listener);
    registerHostVenue({ id: 'notify-a', timeframes: ['D'], maxLimit: 0 });
    expect(listener).toHaveBeenCalledTimes(1);

    off();
    registerHostVenue({ id: 'notify-b', timeframes: ['D'], maxLimit: 0 });
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
