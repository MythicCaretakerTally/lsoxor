// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 腾讯的 manifest：一个身份 + 两个切面。
 *
 * 腾讯还有行情湖驱动与详情 provider 两个面；它们不在 M1 的 manifest 里，
 * 已随 manifest 注册；lake 不再单独注入。
 *
 * @module dsh-invest-provider-tencent-finance/shared/manifest
 */

import type { DataKind, ExecutionFacet, HistoryFacet, LakeFacet, MarketKey, Timeframe, VenueManifest } from 'dsh-invest';
import { executorIdOf } from 'dsh-invest/identity';
import {
  tencentCnIndexSymbolOf,
  tencentHkSymbolOf,
  tencentTradableSymbolOf,
  tencentWorldIndexSymbolOf,
} from '../host/symbol.ts';
import {
  tencentAshareAccepts,
  tencentCatalogFacet,
  tencentCnIndexAccepts,
  tencentHistoryFacet,
  tencentMarkets,
  tencentWorldIndexAccepts,
} from '../host/facets.ts';
import { createTencentStockDriver, LAKE_CALENDAR } from '../host/lake.ts';
import { createTencentQuoteFacet } from '../host/datasets.ts';
import { A_SHARE_HOLIDAYS } from '../host/holidays.ts';
import { tencentHkCatalogFacet } from '../host/hk-catalog.ts';
import { tencentIndexCatalogFacet, tencentWorldIndexCatalogFacet } from '../host/static-catalog.ts';
import { createTencentPaperExecutor, type TencentMarketRules } from '../host/tencent-paper.ts';
import { createTencentStream } from '../host/stream.ts';
import { SOURCE_DESCRIPTION, SOURCE_ID, SOURCE_LABEL } from './descriptor.ts';

/** 湖切面：A 股交易时段日历 + 1 请求/秒的保守权重。 */
function tencentLakeFacet(): LakeFacet {
  return {
    caps: { markets: ['stock'], kinds: ['trade'], weightPerMinute: 60, calendars: { stock: LAKE_CALENDAR } },
    map: { venue: SOURCE_ID, marketType: 'stock' },
    create(port) {
      const bars = createTencentStockDriver(port.fetchJson as never);
      // `create()` 的对象是核心读市场元数据的那一层；只把 bars 放进去会丢掉
      // `timeframes`，UI 就会按核心的 11 档默认值显示。
      const driver: {
        readonly id: string;
        readonly marketTypes: readonly string[];
        readonly kinds: readonly DataKind[];
        readonly timeframes: readonly Timeframe[];
        readonly bars: typeof bars;
      } = {
        id: bars.id,
        marketTypes: bars.marketTypes,
        kinds: bars.kinds,
        timeframes: bars.timeframes,
        bars,
      };
      return driver;
    },
  };
}

/** A 股/ETF 的费用与涨跌停规则。 */
const A_SHARE_RULES: TencentMarketRules = {
  lotSize: 100,
  t1: true,
  priceLimitBps: 1_000,
  commissionBps: 3,
  commissionMin: 5,
  // 现行 A 股卖出印花税 0.05%（5bp）。
  stampDutyBps: 5,
  stampDutyOnSellOnly: true,
  transferBps: 0.1,
  handlingBps: 0.341,
  regulatoryBps: 0.2,
};

/** ETF 与 A 股共用行情与 T+1，但免印花税与过户费。 */
const A_SHARE_ETF_RULES: TencentMarketRules = {
  ...A_SHARE_RULES,
  stampDutyBps: 0,
  transferBps: 0,
};

/** 港股规则：T+0、双边印花税、一手由标的自己定（缺省 100）。 */
const HK_RULES: TencentMarketRules = {
  lotSize: 100,
  t1: false,
  commissionBps: 3,
  commissionMin: 5,
  stampDutyBps: 10,
  stampDutyOnSellOnly: false,
  transferBps: 0,
};

/**
 * 一个交易所子 venue 的执行切面。
 *
 * 子 venue（`tencent.sh` 等）只是执行/账户的名字，行情仍从 `tencent/stock` 读；
 * 这样同一个市场可以有「统一一个」和「按交易所拆开」两套执行器，而不必复制行情。
 * @param venue - 执行器所属 venue。
 * @param markets - 该 venue 暴露的市场键。
 * @param dataMarket - 行情湖里的市场键。
 * @param currency - 记账币种。
 * @param rules - 默认交易规则与费用。
 * @param rulesFor - 按市场覆盖规则（ETF 免印花税/过户费）。
 * @returns 只含 paper 的执行切面。
 */
function executionOf(
  venue: string,
  markets: readonly MarketKey[],
  dataMarket: string,
  currency: 'CNY' | 'HKD',
  rules: TencentMarketRules,
  timeframe?: string,
  executorId?: (mode: 'paper' | 'testnet' | 'live', market: MarketKey) => string,
  rulesFor?: (market: MarketKey) => TencentMarketRules,
): ExecutionFacet {
  const idOf = executorId ?? ((mode: 'paper' | 'testnet' | 'live', market: MarketKey) => executorIdOf(mode, venue, market));
  return {
    perMarket: true,
    caps: { modes: ['paper'], markets, methods: ['createOrder', 'cancelOrder', 'fetchBalance', 'fetchPositions'] },
    credential: [],
    executorId: idOf,
    createIn(mode, market, scope) {
      return createTencentPaperExecutor({
        scope,
        id: idOf(mode, market),
        venue,
        marketType: market,
        dataVenue: SOURCE_ID,
        dataMarketType: dataMarket,
        currency,
        rules: rulesFor?.(market) ?? rules,
        ...(timeframe === undefined ? {} : { timeframe }),
        now: scope.now,
      });
    },
  };
}

/** 一个腾讯子 venue 的 manifest 骨架（只有 stock 的 4 个）。 */
function subVenue(
  id: string,
  display: { zh: string; en: string },
  aliases: readonly string[],
  matches: (ticker: string) => boolean,
  catalog = tencentCatalogFacet(),
  history: HistoryFacet = tencentHistoryFacet(),
): VenueManifest {
  return {
    id,
    display,
    description: SOURCE_DESCRIPTION,
    assetClass: 'equity',
    marketType: 'stock',
    order: 10,
    aliases: [...aliases],
    markets: [{
      family: 'stock',
      display,
      symbols: { matches },
      clock: {
        timezone: id.endsWith('.hk') ? 'Asia/Hong_Kong' : 'Asia/Shanghai',
        sessions: id.endsWith('.hk')
          ? [{ open: '09:30', close: '12:00' }, { open: '13:00', close: '16:00' }]
          : [{ open: '09:30', close: '11:30' }, { open: '13:00', close: '15:00' }],
        ...(id.endsWith('.hk') ? {} : { auctions: [{ open: '09:15', close: '09:25' }, { open: '14:57', close: '15:00' }] }),
        holidays: A_SHARE_HOLIDAYS,
      },
    }],
    facets: {
      catalog,
      history,
      /*
       * 湖驱动按 `venue:marketType` 去重；4 个子 venue 与 `tencent` 读同一份
       * `tencent/stock`，都声明 lake 会重复注册同一个 driver。湖只由主 venue
       * 拥有，子 venue 只多出执行面。
       */
      execution: executionOf(id, ['stock'], 'stock', id.endsWith('.hk') ? 'HKD' : 'CNY', id.endsWith('.hk') ? HK_RULES : A_SHARE_RULES),
    },
  };
}

/**
 * 腾讯的注册项。
 *
 * 行情以 `tencent`（A 股 / ETF）与 `tencent.hk`（港股）两个市场面注册：港股
 * 只有日/周/月（`mkline` 只认沪深代码），拆开才能让 `caps.timeframes` 说真话。
 * 执行器按交易所拆成 `tencent` / `tencent.sh` / `tencent.sz` / `tencent.bj` /
 * `tencent.hk`。
 * @returns 8 个 manifest（共 7 个 paper 执行器）。
 */
export function tencentManifests(): readonly VenueManifest[] {
  return [
    {
      id: SOURCE_ID,
      display: SOURCE_LABEL,
      description: SOURCE_DESCRIPTION,
      assetClass: 'equity',
      marketType: 'stock',
      order: 10,
      // 自选/TradingView 导入的交易所前缀（`SSE:600519` / `SZSE:000001` / `BSE:430047`）
      // 只认源声明过的 id/aliases；缺了这段，删掉客户端静态表后这些导入会解析不出来。
      aliases: ['SSE', 'SZSE', 'BSE'],
      markets: tencentMarkets(),
      /*
       * 图表/自选存的是 `VENUE:TICKER`，不带市场段；多市场 venue 必须用这个
       * 默认值补上市场轴，否则 `tencent:000002` 的历史读取会被判成
       * no-timeframe（图表空白、`/data/tencent/bars` 404）。股票与 ETF 共用
       * 同一批代码，行情本身也同一条序列，所以缺省取股票。
       */
      defaultMarket: 'stock',
      facets: {
        catalog: tencentCatalogFacet(),
        history: tencentHistoryFacet(undefined, undefined, tencentTradableSymbolOf, {
          planes: { stock: 'stock:cn', etf: 'etf:cn' },
        }),
        lake: tencentLakeFacet(),
        execution: executionOf(
          SOURCE_ID,
          ['stock', 'etf'],
          'stock',
          'CNY',
          A_SHARE_RULES,
          undefined,
          undefined,
          (market) => market === 'etf' ? A_SHARE_ETF_RULES : A_SHARE_RULES,
        ),
        stream: createTencentStream({ warn: (message) => console.warn(`[tencent] ${message}`) }),
        quote: createTencentQuoteFacet(),
      },
    },
    subVenue('tencent.sh', { zh: '沪市 A 股', en: 'Shanghai A-shares' }, ['SSE'], tencentAshareAccepts),
    subVenue('tencent.sz', { zh: '深市 A 股', en: 'Shenzhen A-shares' }, ['SZSE'], tencentAshareAccepts),
    subVenue('tencent.bj', { zh: '北交所', en: 'Beijing Stock Exchange' }, ['BSE'], tencentAshareAccepts),
    subVenue(
      'tencent.hk',
      { zh: '港股', en: 'Hong Kong stocks' },
      [],
      (ticker) => /^hk\d{5}$/i.test(ticker.trim()),
      tencentHkCatalogFacet(),
      tencentHistoryFacet(undefined, undefined, tencentHkSymbolOf, {
        minute: false,
        label: '港股',
        planes: { stock: 'stock:hk' },
      }),
    ),
    dailyVenue(),
    indexVenue(),
    worldIndexVenue(),
  ];
}

/**
 * A 股日线变体：身份是 `tencent-1d`，行情仍读 `tencent/stock` 的 **1d** 序列。
 *
 * 为什么单独一个 venue：核心按 `(venue, market, mode)` 投影执行器，同一个
 * `tencent:stock` 放不下第二个模拟盘；`-1d` 后缀让执行器 id 变成
 * `paper:tencent-1d:stock`，与全周期执行器并存而不冲突。
 */
function dailyVenue(): VenueManifest {
  return {
    id: 'tencent-1d',
    display: { zh: '腾讯日线', en: 'Tencent Daily' },
    description: SOURCE_DESCRIPTION,
    assetClass: 'equity',
    marketType: 'stock',
    order: 11,
    aliases: [],
    markets: [{
      family: 'stock',
      display: { zh: 'A 股（日线）', en: 'A-shares (daily)' },
      symbols: { matches: tencentAshareAccepts },
      clock: {
        timezone: 'Asia/Shanghai',
        sessions: [{ open: '09:30', close: '11:30' }, { open: '13:00', close: '15:00' }],
        auctions: [{ open: '09:15', close: '09:25' }, { open: '14:57', close: '15:00' }],
        holidays: A_SHARE_HOLIDAYS,
      },
    }],
    facets: {
      catalog: tencentCatalogFacet(),
      history: tencentHistoryFacet(),
      // 不声明 lake：`tencent/stock` 的驱动已由主 venue 注册。
      execution: executionOf('tencent', ['stock'], 'stock', 'CNY', A_SHARE_RULES, '1d', (mode) => `${mode}:tencent:stock:1d`),
    },
  };
}


/**
 * A 股指数 K 线 venue。
 *
 * 指数不是可交易标的，所以只有 `history` 与静态 `catalog`（常见指数的蓝筹种子，
 * 不是全市场），没有执行/详情；详情页的
 * header 用 quoteHint，tab 用 dataset。核心按 `assetClass: 'index'` 选模板，
 * 不会被个股模板误匹配。
 */
function indexVenue(): VenueManifest {
  const stockMarket = tencentMarkets()[0]!;
  return {
    id: 'tencent.index',
    display: { zh: '腾讯指数', en: 'Tencent index' },
    description: {
      zh: 'A 股指数 K 线（腾讯 kline，仅不复权）',
      en: 'CN index candles (Tencent kline, unadjusted only)',
    },
    assetClass: 'index',
    marketType: 'stock',
    order: 12,
    markets: [{
      ...stockMarket,
      display: { zh: '指数', en: 'Indices' },
      symbols: { matches: tencentCnIndexAccepts },
    }],
    facets: {
      catalog: tencentIndexCatalogFacet(),
      history: tencentHistoryFacet(undefined, undefined, tencentCnIndexSymbolOf, {
        label: '指数',
        unadjusted: true,
        planes: { stock: 'index:cn' },
      }),
    },
  };
}

/**
 * 港 / 美指数 K 线 venue。
 *
 * 与 A 股指数分开是因为上游只给这两类日/周/月：`mkline` 对 `hkHSI` / `usINX`
 * 回 `param error`，合并成一个 venue 就只能声明一个周期表，必然对其中一边撒谎。
 * 不声明 `clock`：港股与美股时区不同，猜一个会把整段盘外时间涂成交易时段。
 */
function worldIndexVenue(): VenueManifest {
  return {
    id: 'tencent.index.world',
    display: { zh: '腾讯全球指数', en: 'Tencent global indices' },
    description: {
      zh: '港股 / 美股指数 K 线（腾讯 kline，仅日 / 周 / 月、不复权）',
      en: 'HK / US index candles (Tencent kline, daily / weekly / monthly, unadjusted)',
    },
    assetClass: 'index',
    marketType: 'stock',
    order: 13,
    aliases: [],
    markets: [{
      family: 'stock',
      display: { zh: '全球指数', en: 'Global indices' },
      symbols: { matches: tencentWorldIndexAccepts },
    }],
    facets: {
      catalog: tencentWorldIndexCatalogFacet(),
      history: tencentHistoryFacet(undefined, undefined, tencentWorldIndexSymbolOf, {
        minute: false,
        label: '全球指数',
        unadjusted: true,
        planes: { stock: 'index:world' },
      }),
    },
  };
}
