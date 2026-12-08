// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 通用 symbol search 面板:报价缓存与索引刷新闸。
 *
 * 这两条都在「打开面板 + 目录预热」这条链上,靠计数与计时观察 —— 断言的是
 * 请求了几次、请求了哪些 id,不是渲染细节。
 */

import { describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import {
  categoryMarkOf,
  SymbolSearchPanel,
  type SymbolCatalogPort,
  type SymbolSearchAddItem,
  type SymbolCatalogRow,
  type SymbolQuoteTarget,
  type SymbolScopedSearch,
  type SymbolSourceInfo,
} from '../../src/client/components/symbol-search-panel.tsx';
import type { WatchlistQuote } from '../../src/shared/watchlist.ts';
import { instrumentRefKey } from '../../src/shared/invest/identity.ts';
import { mount, type Mounted } from './helpers/kit.ts';

interface SearchCall {
  readonly q: string;
  readonly limit: number;
  readonly offset: number;
}

interface Harness {
  readonly api: SymbolCatalogPort;
  readonly searches: SearchCall[];
  indexRows: number;
  statusCalls: number;
}

/** 一批互不相同的目录行;venue 由用例给,避免用例之间共用报价缓存。 */
function catalogRows(venue: string, count: number): SymbolCatalogRow[] {
  return Array.from({ length: count }, (_, index) => ({
    venue,
    market: 'spot',
    ticker: `${venue.toUpperCase()}${String(index).padStart(4, '0')}USDT`,
    base: `${venue.toUpperCase()}${String(index).padStart(4, '0')}`,
    quote: 'USDT',
    name: `Token ${index}`,
  }));
}

function harness(venue: string, count = 120): Harness {
  const rows = catalogRows(venue, count);
  const searches: SearchCall[] = [];
  const state: Harness = {
    searches,
    indexRows: count,
    statusCalls: 0,
    api: {
      async sources() {
        return [{
          id: venue,
          label: { zh: '测试源', en: 'Test venue' },
          assetClass: 'crypto',
          order: 0,
          venue: { capabilities: { enumerate: true } },
        }];
      },
      async catalogStatus() {
        state.statusCalls += 1;
        return { ok: true, index: { available: true, rows: state.indexRows } };
      },
      async catalogSearch(q, limit, offset) {
        const take = limit ?? 500;
        searches.push({ q, limit: take, offset: offset ?? 0 });
        return {
          ok: true,
          q,
          rows: rows.slice(offset ?? 0, (offset ?? 0) + take),
          total: rows.length,
          limit: take,
        };
      },
      async catalogWarm() {
        return {
          ok: true,
          warming: { running: false, total: 1, done: 1, failed: 0, pending: 0, active: 0 },
        };
      },
    },
  };
  return state;
}

/** 一个会记账的 `loadQuotes`:每条被请求的标的都给价格 10 与一段分时。 */
function quoteLoader(
  calls: SymbolQuoteTarget[][],
): (targets: readonly SymbolQuoteTarget[]) => Promise<ReadonlyMap<string, WatchlistQuote>> {
  return async (targets) => {
    calls.push([...targets]);
    const quotes = new Map<string, WatchlistQuote>();
    for (const target of targets) {
      const key = instrumentRefKey(target);
      quotes.set(key, {
        key,
        venue: target.venue,
        ticker: target.ticker,
        ...(target.market === undefined ? {} : { market: target.market }),
        price: 10,
        prevClose: 9,
        pct: 1,
        chg: 1,
        spark: [9, 9.4, 9.8, 10],
        sparkAverage: [9.1, 9.3, 9.6, 9.9],
        providerId: target.venue,
        asOf: Date.now(),
        fetchedAt: Date.now(),
        stale: false,
      });
    }
    return quotes;
  };
}

function render(
  state: Harness,
  loadQuotes: (targets: readonly SymbolQuoteTarget[]) => Promise<ReadonlyMap<string, WatchlistQuote>>,
): Mounted {
  return mount(
    <SymbolSearchPanel
      t={(key) => key}
      api={state.api}
      mode="dialog"
      selection="single"
      loadQuotes={loadQuotes}
      onPick={() => {}}
      onClose={() => {}}
    />,
  );
}

async function settle(ms: number): Promise<void> {
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, ms); }); });
}

/** 等目录探测(源 → 状态 → 预热)+ 200ms 去抖 + 报价 150ms 合并窗口。 */
async function settleOpen(): Promise<void> {
  await settle(900);
  await settle(500);
  // 报价的合并窗口在行画出来之后才起算,所以再等一轮;面板的异步链会把
  // 行渲染推到上一个 act 的末尾。
  await settle(400);
}

function dispatchRevision(): void {
  window.dispatchEvent(new CustomEvent('dsh-invest:catalog', { detail: { type: 'revision' } }));
}

describe('categoryMarkOf', () => {
  const entry = (patch: Record<string, unknown>) => ({
    key: 'x:1', venue: 'x', provider: 'x', venueLabel: 'X', ticker: '1', base: '1', quote: '', ...patch,
  }) as never;
  const source = (id: string, label: string, assetClass = 'equity'): SymbolSourceInfo => ({
    id,
    label: { zh: label, en: label },
    assetClass,
    venue: { capabilities: { enumerate: true } },
  });

  it('目录里的股票市场键是 stock 时按源判地区，不把它当标记', () => {
    const aShare = categoryMarkOf(
      entry({ sourceAssetClass: 'equity', market: 'stock', ticker: '600519' }),
      source('tencent', '腾讯行情'),
    );
    expect(aShare).toEqual({ key: 'a-share', label: 'A' });
    expect(categoryMarkOf(
      entry({ sourceAssetClass: 'equity', market: 'stock', ticker: 'AAPL' }),
      source('polygon', 'Polygon 美股'),
    )).toEqual({ key: 'us', label: 'US' });
    expect(categoryMarkOf(
      entry({ sourceAssetClass: 'equity', market: 'stock', ticker: '0700.HK' }),
      source('tencent.hk', '港股'),
    )).toEqual({ key: 'hk', label: 'HK' });
    // 判据是地区，不是 market 的前两个字母。
    expect(aShare.label).not.toBe('ST');
  });

  it('资产类别优先于地区，缺源级类别时读行级 type', () => {
    expect(categoryMarkOf(entry({ sourceAssetClass: 'etf', market: 'stock', ticker: '510300' })))
      .toEqual({ key: 'etf', label: 'ETF' });
    expect(categoryMarkOf(entry({ type: 'crypto', market: 'spot', ticker: 'BTCUSDT' })))
      .toEqual({ key: 'crypto', label: 'C' });
    expect(categoryMarkOf(entry({ sourceAssetClass: 'equity', market: 'stock', ticker: '600519' })))
      .toEqual({ key: 'equity', label: 'STK' });
    expect(categoryMarkOf(entry({ ticker: 'AAPL' }))).toEqual({ key: 'other', label: '?' });
  });
});

describe('SymbolSearchPanel 的报价请求', () => {
  it('只为画出来的那一段取报价,并在面板重开后直接用缓存', async () => {
    const state = harness('quoteone', 120);
    const calls: SymbolQuoteTarget[][] = [];
    const load = quoteLoader(calls);

    const first = render(state, load);
    await settleOpen();
    // 已加载 120 行,但只画了 40 行(jsdom 没有布局):只为这 40 行取一次。
    expect(calls).toHaveLength(1);
    expect(calls[0]!.length).toBeGreaterThan(0);
    expect(calls[0]!.length).toBeLessThanOrEqual(40);
    expect(calls[0]!.length).toBeLessThan(120);
    // 目标带市场轴:宿主据此挑市场规则,不止是 venue:ticker。
    expect(calls[0]![0]!.market).toBe('spot');
    const priced = first.query('.dsh-invest-watchlist-add-price strong')?.textContent;
    expect(priced).toBe('10');
    first.unmount();

    // 重开:同一批 id 已经缓存,不该再打一轮上游。
    const second = render(state, load);
    await settleOpen();
    expect(calls).toHaveLength(1);
    // 缓存里的价格仍然画得出来。
    expect(second.query('.dsh-invest-watchlist-add-price strong')?.textContent).toBe('10');
    second.unmount();
  });
});

describe('SymbolSearchPanel 的索引刷新', () => {
  it('预热期的一串 revision 事件只换一次表头,索引没长就不重取', async () => {
    const state = harness('refreshone', 60);
    const calls: SymbolQuoteTarget[][] = [];
    const view = render(state, quoteLoader(calls));
    await settleOpen();

    const initialSearches = state.searches.length;
    const initialStatus = state.statusCalls;
    expect(initialSearches).toBeGreaterThan(0);

    // 索引长出新行:一串事件合成一次状态查询 + 一次表头重取。
    state.indexRows = 400;
    for (let step = 0; step < 5; step += 1) dispatchRevision();
    await settle(600);
    expect(state.statusCalls).toBe(initialStatus + 1);
    expect(state.searches).toHaveLength(initialSearches + 1);
    const refresh = state.searches[state.searches.length - 1]!;
    expect(refresh).toMatchObject({ q: '', limit: 120, offset: 0 });

    // 紧接着再来一串:被最小间隔挡住,不发状态也不发搜索。
    for (let step = 0; step < 5; step += 1) dispatchRevision();
    await settle(600);
    expect(state.statusCalls).toBe(initialStatus + 1);
    expect(state.searches).toHaveLength(initialSearches + 1);

    // 过了最小间隔、但索引行数没变:只更新进度,不重取表头。
    await settle(2_600);
    for (let step = 0; step < 3; step += 1) dispatchRevision();
    await settle(600);
    expect(state.statusCalls).toBe(initialStatus + 2);
    expect(state.searches).toHaveLength(initialSearches + 1);

    view.unmount();
  }, 20_000);
});

describe('SymbolSearchPanel 的跨搜索多选', () => {
  it('分两次搜到的标的都在确认时交回', async () => {
    const row = (ticker: string): SymbolCatalogRow => ({
      venue: 'multi', ticker, market: 'spot', base: ticker, quote: 'USDT', name: ticker,
    });
    const onConfirm = vi.fn();
    const view = mount(
      <SymbolSearchPanel
        t={(key) => key}
        api={{
          async sources() {
            return [{
              id: 'multi', label: { zh: '多选源', en: 'Multi' }, assetClass: 'crypto', order: 0,
              venue: { capabilities: { enumerate: true } },
            }];
          },
          async catalogStatus() { return { ok: true, index: { available: true, rows: 2 } }; },
          async catalogSearch(q, limit) {
            const rows = q === 'AAA' ? [row('AAA')] : q === 'BBB' ? [row('BBB')] : [row('AAA'), row('BBB')];
            return { ok: true, q, rows: rows.slice(0, limit ?? 500), total: rows.length, limit: limit ?? 500 };
          },
          async catalogWarm() {
            return { ok: true, warming: { running: false, total: 1, done: 1, failed: 0, pending: 0, active: 0 } };
          },
        }}
        mode="dialog"
        selection="multiple"
        loadQuotes={async () => new Map()}
        onConfirm={onConfirm}
        onClose={() => {}}
      />,
    );
    await settleOpen();

    const input = view.query('[data-testid="batch-input"]') as HTMLInputElement;
    const type = async (text: string): Promise<void> => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      await act(async () => {
        setter?.call(input, text);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await settle(500);
    };

    await type('AAA');
    (view.query('input[aria-label="AAA"]') as HTMLInputElement).click();
    await type('BBB');
    (view.query('input[aria-label="BBB"]') as HTMLInputElement).click();
    await act(async () => {
      (view.query('[data-testid="batch-submit"]') as HTMLButtonElement).click();
    });

    expect(onConfirm).toHaveBeenCalledTimes(1);
    const entries = onConfirm.mock.calls[0]![0] as readonly { ticker: string }[];
    expect(entries.map((entry) => entry.ticker).sort()).toEqual(['AAA', 'BBB']);
    view.unmount();
  });

  it('确认添加时把目录名字一起交给写入方', async () => {
    const row: SymbolCatalogRow = {
      venue: 'multi', ticker: 'AAA', market: 'spot', base: 'AAA', quote: 'USDT', name: '阿尔法',
    };
    const onAdd = vi.fn(async (_items: readonly SymbolSearchAddItem[]) => true);
    const view = mount(
      <SymbolSearchPanel
        t={(key) => key}
        api={{
          async sources() {
            return [{
              id: 'multi', label: { zh: '多选源', en: 'Multi' }, assetClass: 'crypto', order: 0,
              venue: { capabilities: { enumerate: true } },
            }];
          },
          async catalogStatus() { return { ok: true, index: { available: true, rows: 1 } }; },
          async catalogSearch(q, limit) {
            return { ok: true, q, rows: [row].slice(0, limit ?? 500), total: 1, limit: limit ?? 500 };
          },
          async catalogWarm() {
            return { ok: true, warming: { running: false, total: 1, done: 1, failed: 0, pending: 0, active: 0 } };
          },
        }}
        mode="dialog"
        selection="multiple"
        groupId="g-default"
        loadQuotes={async () => new Map()}
        onAdd={onAdd}
        onClose={() => {}}
      />,
    );
    await settleOpen();

    await act(async () => {
      (view.query('input[aria-label="AAA"]') as HTMLInputElement).click();
    });
    await act(async () => {
      (view.query('[data-testid="batch-submit"]') as HTMLButtonElement).click();
    });

    expect(onAdd).toHaveBeenCalledTimes(1);
    const added = onAdd.mock.calls[0]![0];
    expect(added[0]).toMatchObject({
      venue: 'multi',
      ticker: 'AAA',
      market: 'spot',
      name: '阿尔法',
      groupId: 'g-default',
    });
    view.unmount();
  });
});


describe('SymbolSearchPanel 的市场分类', () => {
  function source(
    id: string,
    zh: string,
    en: string,
    extra: Partial<SymbolSourceInfo> = {},
  ): SymbolSourceInfo {
    return {
      id,
      label: { zh, en },
      assetClass: 'equity',
      marketType: 'stock',
      venue: { capabilities: { enumerate: true } },
      ...extra,
    };
  }

  it('港美股按标的地区拆成港股与美股；展示名认不出的 A 股源按说明归到 A 股', async () => {
    const rows: SymbolCatalogRow[] = [
      { venue: 'tencent', market: 'stock', ticker: '600519', name: '贵州茅台', base: '600519' },
      { venue: 'tdx', market: 'stock', ticker: '000001', name: '平安银行', base: '000001' },
      { venue: 'futu.sh', market: 'stock', ticker: '600036.SH', name: '招商银行', base: '600036.SH' },
      { venue: 'longbridge', market: 'stock', ticker: '700.HK', name: '腾讯控股', base: '700.HK' },
      { venue: 'longbridge', market: 'stock', ticker: 'AAPL.US', name: 'Apple', base: 'AAPL.US' },
      { venue: 'binance', market: 'spot', ticker: 'BTC/USDT', name: 'Bitcoin', base: 'BTC', quote: 'USDT' },
    ];
    const searches: (readonly string[] | undefined)[] = [];
    const sources: readonly SymbolSourceInfo[] = [
      source('tencent', '腾讯行情', 'Tencent Finance'),
      source('futu.sh', 'Futu 沪股', 'Futu Shanghai'),
      source('tdx', '通达信盘后包', 'TDX end-of-day packages', {
        description: {
          zh: '通达信官网按日发布的沪深京 A 股盘后包：全市场日行情',
          en: 'TDX daily packages: whole-market A-share end-of-day quotes',
        },
      }),
      source('longbridge', '长桥 港股/美股', 'Longbridge HK/US'),
      {
        id: 'binance',
        label: { zh: '币安', en: 'Binance' },
        assetClass: 'crypto',
        marketType: 'spot',
        venue: { capabilities: { enumerate: true } },
      },
    ];
    const api: SymbolCatalogPort = {
      async sources() { return sources; },
      async catalogStatus() { return { ok: true, index: { available: true, rows: rows.length } }; },
      async catalogSearch(q, limit, offset, venues) {
        searches.push(venues);
        const scoped = venues === undefined ? rows : rows.filter((row) => venues.includes(row.venue));
        const start = offset ?? 0;
        const take = limit ?? 500;
        return { ok: true, q, rows: scoped.slice(start, start + take), total: scoped.length, limit: take };
      },
      async catalogWarm() {
        return { ok: true, warming: { running: false, total: 1, done: 1, failed: 0, pending: 0, active: 0 } };
      },
    };
    const view = mount(
      <SymbolSearchPanel
        t={(key) => key}
        api={api}
        mode="dialog"
        selection="single"
        loadQuotes={async () => new Map()}
        onPick={() => {}}
        onClose={() => {}}
      />,
    );
    await settleOpen();

    const tabs = (): readonly (string | null)[] => view
      .queryAll('.dsh-invest-watchlist-add-tab')
      .map((node) => node.textContent);
    // 没有「港美股」也没有「股票」：长桥拆到港股/美股，通达信与 Futu 沪股归 A 股。
    expect(tabs()).toEqual([
      'add.tabAll',
      'add.market.cn',
      'add.market.hk',
      'add.market.us',
      'add.market.crypto',
    ]);

    const names = (): readonly (string | null)[] => view
      .queryAll('.dsh-invest-watchlist-add-row .dsh-invest-watchlist-add-name strong')
      .map((node) => node.textContent);
    const clickTab = async (id: string): Promise<void> => {
      const button = view.queryAll('.dsh-invest-watchlist-add-tab')
        .find((node) => node.textContent === id) as HTMLButtonElement | undefined;
      expect(button).toBeDefined();
      await act(async () => { button!.click(); });
      await settle(600);
    };
    const lastVenues = (): readonly string[] => searches[searches.length - 1] ?? [];

    await clickTab('add.market.hk');
    // 港股 tab 下推长桥（它同时有港/美行），但只画港股那几行。
    expect(lastVenues()).toContain('longbridge');
    expect(lastVenues()).not.toContain('tdx');
    expect(names()).toEqual(['腾讯控股']);

    await clickTab('add.market.us');
    expect(names()).toEqual(['Apple']);

    await clickTab('add.market.cn');
    // 说明文字里的「沪深京 A 股」把通达信归到 A 股；股票按代码排。
    expect(lastVenues()).toEqual(['futu.sh', 'tdx', 'tencent']);
    expect(names()).toEqual(['平安银行', '招商银行', '贵州茅台']);

    view.unmount();
  });

  it('同一个期货源里，股指/国债与大宗商品分席', async () => {
    const rows: SymbolCatalogRow[] = [
      { venue: 'sina.futures', market: 'stock', ticker: 'if', name: '沪深 300 股指主连', type: 'futures', assetClass: 'future' },
      { venue: 'sina.futures', market: 'stock', ticker: 'au', name: '沪金主连', type: 'commodity', assetClass: 'future' },
      { venue: 'sina.futures', market: 'stock', ticker: 'cu', name: '沪铜主连', type: 'commodity', assetClass: 'future' },
    ];
    const futuresSource = source('sina.futures', '新浪期货', 'Sina futures', {
      assetClass: 'future',
      marketType: 'future',
      description: {
        zh: '中金所 / 国内商品连续合约与纽约、伦敦、新加坡外盘期货的日线',
        en: 'Daily candles for CFFEX / domestic continuous contracts and overseas futures',
      },
    });
    const searches: (readonly string[] | undefined)[] = [];
    const api: SymbolCatalogPort = {
      async sources() { return [futuresSource]; },
      async catalogStatus() { return { ok: true, index: { available: true, rows: rows.length } }; },
      async catalogSearch(q, limit, offset, venues) {
        searches.push(venues);
        const scoped = venues === undefined ? rows : rows.filter((row) => venues.includes(row.venue));
        const start = offset ?? 0;
        const take = limit ?? 500;
        return { ok: true, q, rows: scoped.slice(start, start + take), total: scoped.length, limit: take };
      },
      async catalogWarm() {
        return { ok: true, warming: { running: false, total: 1, done: 1, failed: 0, pending: 0, active: 0 } };
      },
    };
    const view = mount(
      <SymbolSearchPanel
        t={(key) => key}
        api={api}
        mode="dialog"
        selection="single"
        loadQuotes={async () => new Map()}
        onPick={() => {}}
        onClose={() => {}}
      />,
    );
    await settleOpen();

    const tabs = (): readonly (string | null)[] => view
      .queryAll('.dsh-invest-watchlist-add-tab')
      .map((node) => node.textContent);
    expect(tabs()).toEqual(['add.tabAll', 'add.market.futures', 'add.market.commodity']);

    const names = (): readonly (string | null)[] => view
      .queryAll('.dsh-invest-watchlist-add-row .dsh-invest-watchlist-add-name strong')
      .map((node) => node.textContent);
    const clickTab = async (id: string): Promise<void> => {
      const button = view.queryAll('.dsh-invest-watchlist-add-tab')
        .find((node) => node.textContent === id) as HTMLButtonElement | undefined;
      expect(button).toBeDefined();
      await act(async () => { button!.click(); });
      await settle(600);
    };

    await clickTab('add.market.commodity');
    expect(searches[searches.length - 1]).toEqual(['sina.futures']);
    expect(names()).toEqual(['沪金主连', '沪铜主连']);

    await clickTab('add.market.futures');
    expect(names()).toEqual(['沪深 300 股指主连']);

    view.unmount();
  });

  it('源声明的市场展示名决定 tab：东京证交所归日股，不落进「股票」', async () => {
    const rows: SymbolCatalogRow[] = [
      { venue: 'jpx', market: 'stock', ticker: '7203', name: 'トヨタ自動車', base: '7203' },
    ];
    const jpx = source('jpx', '东京证交所', 'Tokyo Stock Exchange', {
      description: {
        zh: '东京证券交易所上市名录(免 Key)与 J-Quants 日线(需 API Key,免费档延迟 12 周)',
        en: 'JPX listed companies (no key) and J-Quants daily candles (API key required; the free plan is delayed 12 weeks)',
      },
      venue: {
        capabilities: { enumerate: true },
        markets: ['stock'],
        marketNames: [{ zh: '日股', en: 'Japan stocks' }],
      },
    });
    const api: SymbolCatalogPort = {
      async sources() { return [jpx]; },
      async catalogStatus() { return { ok: true, index: { available: true, rows: rows.length } }; },
      async catalogSearch(q, limit, offset) {
        const start = offset ?? 0;
        const take = limit ?? 500;
        return { ok: true, q, rows: rows.slice(start, start + take), total: rows.length, limit: take };
      },
      async catalogWarm() {
        return { ok: true, warming: { running: false, total: 1, done: 1, failed: 0, pending: 0, active: 0 } };
      },
    };
    const view = mount(
      <SymbolSearchPanel
        t={(key) => key}
        api={api}
        mode="dialog"
        selection="single"
        loadQuotes={async () => new Map()}
        onPick={() => {}}
        onClose={() => {}}
      />,
    );
    await settleOpen();

    const tabs = (): readonly (string | null)[] => view
      .queryAll('.dsh-invest-watchlist-add-tab')
      .map((node) => node.textContent);
    expect(tabs()).toEqual(['add.tabAll', 'add.market.jp']);
    expect(tabs()).not.toContain('add.market.equity');

    const names = (): readonly (string | null)[] => view
      .queryAll('.dsh-invest-watchlist-add-row .dsh-invest-watchlist-add-name strong')
      .map((node) => node.textContent);
    const button = view.queryAll('.dsh-invest-watchlist-add-tab')
      .find((node) => node.textContent === 'add.market.jp') as HTMLButtonElement | undefined;
    expect(button).toBeDefined();
    await act(async () => { button!.click(); });
    await settle(600);
    expect(names()).toEqual(['トヨタ自動車']);

    view.unmount();
  });
});

describe('SymbolSearchPanel 的结果顺序', () => {
  it('默认列表按市值降级链排序，缺市值落到下一档', async () => {
    const rows: SymbolCatalogRow[] = [
      { venue: 'tencent', market: 'stock', ticker: '000002', name: '万科A', base: '000002', turnover: 5e8 },
      { venue: 'tencent', market: 'stock', ticker: '000001', name: '平安银行', base: '000001', marketCap: 2.4e11 },
      { venue: 'tencent', market: 'stock', ticker: '600519', name: '贵州茅台', base: '600519', marketCap: 1.9e12 },
      { venue: 'tencent', market: 'stock', ticker: '601398', name: '工商银行', base: '601398', marketCap: 2.5e12 },
    ];
    const api: SymbolCatalogPort = {
      async sources() {
        return [{
          id: 'tencent', label: { zh: '腾讯行情', en: 'Tencent Finance' },
          assetClass: 'equity', marketType: 'stock', order: 0,
          venue: { capabilities: { enumerate: true } },
        }];
      },
      async catalogStatus() { return { ok: true, index: { available: true, rows: rows.length } }; },
      async catalogSearch(q, limit, offset) {
        const start = offset ?? 0;
        return {
          ok: true, q,
          rows: rows.slice(start, start + (limit ?? 500)),
          total: rows.length,
          limit: limit ?? 500,
        };
      },
      async catalogWarm() {
        return { ok: true, warming: { running: false, total: 1, done: 1, failed: 0, pending: 0, active: 0 } };
      },
    };
    const view = mount(
      <SymbolSearchPanel
        t={(key) => key}
        api={api}
        mode="dialog"
        selection="single"
        loadQuotes={async () => new Map()}
        onPick={() => {}}
        onClose={() => {}}
      />,
    );
    await settleOpen();
    const names = view.queryAll('.dsh-invest-watchlist-add-row .dsh-invest-watchlist-add-name strong')
      .map((node) => node.textContent);
    expect(names).toEqual(['工商银行', '贵州茅台', '平安银行', '万科A']);
    view.unmount();
  });

  it('先按相关度，再按市场与主流币', async () => {
    const rows: SymbolCatalogRow[] = [
      { venue: 'binance', market: 'spot', ticker: 'ADA/USDT', base: 'ADA', quote: 'USDT', name: 'Cardano' },
      { venue: 'binance', market: 'spot', ticker: 'ETHFI/USDT', base: 'ETHFI', quote: 'USDT', name: 'ether.fi' },
      { venue: 'binance', market: 'spot', ticker: 'BTC/USDT', base: 'BTC', quote: 'USDT', name: 'Bitcoin' },
      { venue: 'binance', market: 'spot', ticker: 'ETH/USDT', base: 'ETH', quote: 'USDT', name: 'Ethereum' },
    ];
    const api: SymbolCatalogPort = {
      async sources() {
        return [{
          id: 'binance',
          label: { zh: '币安', en: 'Binance' },
          assetClass: 'crypto',
          order: 0,
          venue: { capabilities: { enumerate: true } },
        }];
      },
      async catalogStatus() {
        return { ok: true, index: { available: true, rows: rows.length } };
      },
      async catalogSearch(q, limit, offset) {
        const take = limit ?? 500;
        const needle = q.trim().toUpperCase();
        // 服务端按 q 过滤；面板不再二次过滤，所以替身也要按同一契约收窄。
        const matches = needle === ''
          ? rows
          : rows.filter((row) => `${row.ticker} ${row.name ?? ''}`.toUpperCase().includes(needle));
        return {
          ok: true,
          q,
          rows: matches.slice(offset ?? 0, (offset ?? 0) + take),
          total: matches.length,
          limit: take,
        };
      },
      async catalogWarm() {
        return { ok: true, warming: { running: false, total: 1, done: 1, failed: 0, pending: 0, active: 0 } };
      },
    };
    const view = mount(
      <SymbolSearchPanel
        t={(key) => key}
        api={api}
        mode="dialog"
        selection="single"
        loadQuotes={async () => new Map()}
        onPick={() => {}}
        onClose={() => {}}
      />,
    );
    await settleOpen();
    const names = (): readonly (string | null)[] =>
      view.queryAll('.dsh-invest-watchlist-add-row .dsh-invest-watchlist-add-name strong').map((node) => node.textContent);
    expect(names()).toEqual(['Bitcoin', 'Ethereum', 'Cardano', 'ether.fi']);

    const input = view.query('[data-testid="batch-input"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(input, 'ETH');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await settle(500);
    expect(names().slice(0, 2)).toEqual(['Ethereum', 'ether.fi']);
    view.unmount();
  });
});

describe('SymbolSearchPanel 的限定 venue 模式', () => {
  it('把查询交给回调，服务端命中的行原样显示', async () => {
    const calls: Array<{ q: string; venues: readonly string[]; offset: number }> = [];
    const rows: SymbolCatalogRow[] = [
      { venue: 'binance', ticker: 'XYZ/USDT', market: 'spot', name: 'Unknown token', description: 'btc proxy' },
    ];
    const search: SymbolScopedSearch = async ({ q, venues, offset }) => {
      calls.push({ q, venues, offset });
      const needle = q.trim().toLowerCase();
      const matches = needle === ''
        ? rows
        : rows.filter((row) => `${row.name ?? ''} ${row.description ?? ''}`.toLowerCase().includes(needle));
      return { rows: matches, total: matches.length };
    };
    const view = mount(
      <SymbolSearchPanel
        t={(key) => key}
        mode="dialog"
        selection="single"
        venues={['binance']}
        search={search}
        onPick={() => {}}
        onClose={() => {}}
      />,
    );
    await settleOpen();
    expect(calls[0]).toMatchObject({ q: '', venues: ['binance'], offset: 0 });

    const input = view.query('[data-testid="batch-input"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(input, 'BTC');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await settle(600);
    expect(calls.some((one) => one.q === 'BTC')).toBe(true);
    // 名字与 ticker 都不含 BTC，只有服务端按 description 命中；前端不再过滤。
    expect(view.text()).toContain('Unknown token');
    view.unmount();
  });
});
