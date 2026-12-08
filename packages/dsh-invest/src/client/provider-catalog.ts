// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 插件页/管理面的产品分类表：包名 → 分组、顺序、chips、覆盖说明、文档链接。
 *
 * 这张表**不是** provider 的注册契约：没登记的包不会被拒绝，只是分组板里没有它、
 * 行页也不会为它自动注册（只有列在这里的包才有行页）。新包要可见就得在这里加一条。
 *
 * @module dsh-invest/client/provider-catalog
 */

import type { LocalizedText } from '../shared/locale.ts';

/** 分组 id。顺序即页面顺序。 */
export type ProviderGroupId = 'a-share' | 'global-equity' | 'crypto' | 'prediction' | 'news' | 'macro' | 'futures' | 'discovery' | 'workbench';

/** 一行能标的能力；文案在字典里（`chip.*`）。 */
export type ProviderChip =
  | 'quote' | 'catalog' | 'detail' | 'news' | 'filing'
  | 'rank' | 'profile' | 'trading' | 'community' | 'snapshot'
  /** 指数/成分这类「不是一只票」的标的。 */
  | 'index'
  /** 估值、财务三表、财务指标这类基本面数据面。 */
  | 'fundamental';

/** 一个 provider（或工作台组件）的展示分类。 */
export interface ProviderCatalogEntry {
  readonly package: string;
  /** 行里显示的名字（产品文案；provider 自己的 locale 是另一份）。 */
  readonly title: LocalizedText;
  readonly group: ProviderGroupId;
  /** 组内顺序；小的在前。 */
  readonly order: number;
  readonly chips: readonly ProviderChip[];
  /** 行里的一句说明；与 locale 描述同义，但由产品统一。 */
  readonly summary: LocalizedText;
  /** 展开里的一行覆盖说明。 */
  readonly coverage: LocalizedText;
  /** 文档地址（GitHub 包目录）。 */
  readonly docs: string;
  /** 是否注册了 provider 配置后端（决定行页里有没有字段）。 */
  readonly configurable?: boolean;
  /**
   * 只在「首页 / 自己的路由」里工作、**不注册 invest 数据面**（venue / dataset / 配置都没有）。
   *
   * 行页据此说「首页应用（登录 + tab）」而不是「未注册（可能已停用）」—— 后者对这类包是
   * 错的：它明明装上了，只是不从投资数据面供货。目前只有 Viben（社区登录 + 三个首页 tab）。
   */
  readonly appOnly?: boolean;
}

/** 分组元数据；标题/说明的文案在字典里。 */
export interface ProviderGroup {
  readonly id: ProviderGroupId;
  readonly order: number;
  readonly titleKey: string;
  readonly descriptionKey: string;
}

const REPO = 'https://github.com/LinXueyuanStdio/dsh-invest/tree/main';

/** 七个分组。 */
export const PROVIDER_GROUPS: readonly ProviderGroup[] = [
  { id: 'a-share', order: 10, titleKey: 'pluginGroup.aShare', descriptionKey: 'pluginGroup.aShareDesc' },
  { id: 'global-equity', order: 20, titleKey: 'pluginGroup.globalEquity', descriptionKey: 'pluginGroup.globalEquityDesc' },
  { id: 'crypto', order: 30, titleKey: 'pluginGroup.crypto', descriptionKey: 'pluginGroup.cryptoDesc' },
  { id: 'prediction', order: 40, titleKey: 'pluginGroup.prediction', descriptionKey: 'pluginGroup.predictionDesc' },
  { id: 'news', order: 50, titleKey: 'pluginGroup.news', descriptionKey: 'pluginGroup.newsDesc' },
  { id: 'macro', order: 55, titleKey: 'pluginGroup.macro', descriptionKey: 'pluginGroup.macroDesc' },
  { id: 'futures', order: 57, titleKey: 'pluginGroup.futures', descriptionKey: 'pluginGroup.futuresDesc' },
  { id: 'discovery', order: 60, titleKey: 'pluginGroup.discovery', descriptionKey: 'pluginGroup.discoveryDesc' },
  { id: 'workbench', order: 70, titleKey: 'pluginGroup.workbench', descriptionKey: 'pluginGroup.workbenchDesc' },
];

/** 61 个数据源。 */
export const PROVIDER_CATALOG: readonly ProviderCatalogEntry[] = [
  {
    package: 'dsh-invest-provider-tencent-finance',
    title: { zh: '腾讯 A 股 / 指数', en: 'Tencent A-shares / Indices' },
    group: 'a-share',
    order: 10,
    chips: ['quote', 'catalog', 'detail'],
    summary: { zh: '沪深京 A 股与指数；K 线、目录、盘口与当日逐笔，免 Key。', en: 'Shanghai/Shenzhen/Beijing A-shares and indices; bars, directory, depth and the day\'s ticks, no key.' },
    coverage: { zh: '沪深京 A 股与主要指数；日线 / 周线 / 月线与分钟线；当日全部分笔（`tencent:ticks`）', en: 'Shanghai/Shenzhen/Beijing A-shares and major indices; daily/weekly/monthly and intraday bars, plus all trade prints for the latest trading day' },
    docs: `${REPO}/integrations/dsh-invest-provider-tencent-finance`,
  },
  {
    package: 'dsh-invest-provider-tushare',
    title: { zh: 'TuShare A 股', en: 'TuShare A-shares' },
    group: 'a-share',
    order: 15,
    chips: ['quote', 'catalog', 'rank', 'fundamental'],
    summary: { zh: '沪深京 A 股目录与日/周/月 K 线（前/后复权），需 Token；另有估值、财务与资金面数据面。', en: 'Shanghai/Shenzhen/Beijing A-share directory and daily/weekly/monthly bars (qfq/hfq), token required; plus valuation, fundamentals and money-flow datasets.' },
    coverage: { zh: '沪深京 A 股（沪 / 深 / 北三份 venue）；日线 / 周线 / 月线（前复权、后复权），估值、财务三表、财务指标、资金流、龙虎榜、股东户数、分红', en: 'Shanghai/Shenzhen/Beijing A-shares (three venues); daily/weekly/monthly (qfq and hfq), valuation, three statements, indicators, money flow, top list, holder count and dividends' },
    docs: `${REPO}/integrations/dsh-invest-provider-tushare`,
    configurable: true,
  },
  {
    package: 'dsh-invest-provider-eastmoney',
    title: { zh: '东方财富 ETF', en: 'Eastmoney ETFs' },
    group: 'a-share',
    order: 20,
    chips: ['quote', 'catalog', 'rank'],
    summary: { zh: '沪深场内 ETF 目录与前复权 K 线；另含指数 / 板块 / 港美目录、A 股新闻与 F10。', en: 'Shanghai/Shenzhen listed ETF directory and adjusted bars; plus index/board/HK/US directories, A-share news and profiles.' },
    coverage: { zh: '沪深场内 ETF；前复权日线、指数 / 板块 / 全球指数 / 港股 / 美股静态目录、A 股新闻与 F10、板块资金流与市场宽度；研报 / 龙虎榜 / 解禁 / 增减持 / 回购 / 质押 / 涨停四池等事件表', en: 'Shanghai/Shenzhen listed ETFs; adjusted daily bars, static directories for CN indices, boards, world indices, HK and US stocks, A-share news and profiles, capital flow and market breadth; research, billboards, lockups, insider trades, buybacks, pledges and the four limit pools' },
    docs: `${REPO}/integrations/dsh-invest-provider-eastmoney`,
  },
  {
    package: 'dsh-invest-provider-sse',
    title: { zh: '上交所 ETF、两融与龙虎榜', en: 'SSE ETFs, margin & billboard' },
    group: 'a-share',
    order: 30,
    chips: ['quote', 'catalog'],
    summary: { zh: '上交所 ETF 目录与日线，另给 ETF 份额、e 互动问答、两融明细与每日交易信息。', en: 'SSE ETF directory and daily bars, plus ETF shares, e-interaction Q&A, margin trading and the daily billboard.' },
    coverage: { zh: '上交所 ETF；日线（周 / 月由日线聚合）；ETF 份额；上证 e 互动全市场问答；官方两融明细；每日交易信息（龙虎榜）含上榜原因与买卖前五营业部', en: 'SSE ETFs; daily bars (weekly/monthly aggregated); ETF shares; market-wide e-interaction Q&A; official margin trading; daily trading disclosures (billboard) with reasons and top-5 seats' },
    docs: `${REPO}/integrations/dsh-invest-provider-sse`,
  },
  {
    package: 'dsh-invest-provider-szse',
    title: { zh: '深交所 ETF', en: 'SZSE ETFs' },
    group: 'a-share',
    order: 40,
    chips: ['quote', 'catalog'],
    summary: { zh: '深交所 ETF 目录与日线，另给 ETF 份额与官方交易日历。', en: 'SZSE ETF directory and daily bars, plus ETF shares and the official trading calendar.' },
    coverage: { zh: '深交所 ETF；日线（周 / 月由日线聚合）；ETF 份额；官方整月交易日历', en: 'SZSE ETFs; daily bars (weekly/monthly aggregated); ETF shares; official month trading calendar' },
    docs: `${REPO}/integrations/dsh-invest-provider-szse`,
  },
  {
    package: 'dsh-invest-provider-klineshare',
    title: { zh: 'KlineShare A 股 / ETF', en: 'KlineShare A-shares / ETFs' },
    group: 'a-share',
    order: 45,
    chips: ['quote', 'catalog', 'snapshot'],
    summary: { zh: 'KlineShare 的 A 股与 ETF 目录、实时行情、多周期 K 线与个股 Tick 推送；需 API Key。', en: 'KlineShare A-share and ETF directory, real-time quotes, multi-timeframe bars and stock tick push; API key required.' },
    coverage: { zh: '沪深京 A 股与沪深 ETF；目录、实时报价、1 / 5 / 15 / 30 / 60 分钟与日 / 周 / 月 K 线；个股 Tick WebSocket', en: 'Shanghai/Shenzhen/Beijing A-shares and Shanghai/Shenzhen ETFs; directory, real-time quotes, 1/5/15/30/60-minute and daily/weekly/monthly bars; stock tick WebSocket' },
    docs: 'https://github.com/LinXueyuanStdio/dsh-invest/tree/main/integrations/dsh-invest-provider-klineshare',
    configurable: true,
  },
  {
    package: 'dsh-invest-provider-tickdb',
    title: { zh: 'TickDB A 股', en: 'TickDB A-shares' },
    group: 'a-share',
    order: 46,
    chips: ['quote', 'catalog', 'snapshot'],
    summary: { zh: 'TickDB 的 A 股目录、实时行情、多周期 K 线与A 股 Tick 推送；需 API Key。', en: 'TickDB A-share directory, real-time quotes, multi-timeframe bars and full-market tick push; API key required.' },
    coverage: { zh: '沪深京 A 股；目录、实时报价、1 / 5 / 15 / 30 / 60 分钟与 2 / 4 小时、日 / 周 / 月 K 线；A 股 Tick WebSocket', en: 'Shanghai/Shenzhen/Beijing A-shares; directory, real-time quotes, 1/5/15/30/60-minute, 2/4-hour and daily/weekly/monthly bars; full-market A-share tick WebSocket' },
    docs: 'https://github.com/LinXueyuanStdio/dsh-invest/tree/main/integrations/dsh-invest-provider-tickdb',
    configurable: true,
  },
  {
    package: 'dsh-invest-provider-ths',
    title: { zh: '同花顺热榜', en: 'THS rankings' },
    group: 'a-share',
    order: 50,
    chips: ['rank'],
    summary: { zh: 'A 股人气热榜与题材归因；只读榜单。', en: 'A-share popularity rankings and theme attribution; read-only.' },
    coverage: { zh: 'A 股人气榜、当日强势股题材归因（人工标签）、涨停揭秘与北向分钟', en: "A-share popularity ranking, the day's strong stocks with editorial theme tags, limit-up breakdown and northbound minutes" },
    docs: `${REPO}/integrations/dsh-invest-provider-ths`,
  },
  {
    package: 'dsh-invest-provider-lixinger',
    title: { zh: '理杏仁', en: 'Lixinger' },
    group: 'a-share',
    order: 55,
    chips: ['index', 'fundamental', 'filing', 'profile'],
    summary: { zh: '指数估值/成分/跟踪基金与个股估值、财务、分红、质押、公告、基金净值；需 Token。', en: 'Index valuation/constituents/tracking funds plus company valuation, financials, dividends, pledges, filings and fund NAV; token required.' },
    coverage: { zh: 'cn / hk / us 的指数与个股；估值与历史分位、成分、K 线、财务三表与指标、分红、股本变动、股权质押、公告，公募基金净值与分红', en: 'CN/HK/US indices and companies; valuation and percentiles, constituents, bars, financial statements and indicators, dividends, share changes, pledges, filings, fund NAV and distributions' },
    docs: `${REPO}/integrations/dsh-invest-provider-lixinger`,
    configurable: true,
  },
  {
    package: 'dsh-invest-provider-cnindex',
    title: { zh: '中证/国证指数', en: 'CSI/CNI indices' },
    group: 'a-share',
    order: 60,
    chips: ['index'],
    summary: { zh: '中证、国证官方指数成分、权重与估值；只有数据面。', en: 'Official CSI and CNI index constituents, weights and valuation; datasets only.' },
    coverage: { zh: '中证（CSI）与国证（CNI）指数；成分名单、权重与估值', en: 'CSI and CNI indices; constituent lists, weights and valuation' },
    docs: `${REPO}/integrations/dsh-invest-provider-cnindex`,
  },
  {
    package: 'dsh-invest-provider-infoway',
    title: { zh: 'Infoway 全球行情', en: 'Infoway global markets' },
    group: 'global-equity',
    order: 5,
    chips: ['quote', 'catalog', 'detail'],
    summary: { zh: '九个市场（美/港/A/日/印/韩/台/加密/外汇）的目录、多周期 K 线与盘口；需 API Key。', en: 'Nine markets (US/HK/CN/JP/IN/KR/TW/crypto/FX): directory, multi-timeframe bars and depth; API key required.' },
    coverage: { zh: '美股 / 港股 / A 股 / 日股 / 印股 / 韩股 / 台股 / 加密货币 / 外汇；标的目录、多周期 K 线与买卖盘', en: 'US / HK / A-share / Japan / India / Korea / Taiwan / crypto / FX; symbol directory, multi-timeframe bars and order book' },
    docs: `${REPO}/integrations/dsh-invest-provider-infoway`,
    configurable: true,
  },
  {
    package: 'dsh-invest-provider-polygon',
    title: { zh: 'Polygon 美股', en: 'Polygon US' },
    group: 'global-equity',
    order: 12,
    chips: ['quote', 'catalog'],
    summary: { zh: '美股分钟与日线 K 线，附静态蓝筹目录；需 API Key，免费档 5 次/分钟。', en: 'US intraday and daily bars plus a static blue-chip directory; API key required, free tier 5 req/min.' },
    coverage: { zh: '美股；静态蓝筹目录、1 / 5 / 15 / 30 / 60 分钟与日线（不复权）', en: 'US equities; static blue-chip directory, 1/5/15/30/60-minute and daily bars (unadjusted)' },
    docs: `${REPO}/integrations/dsh-invest-provider-polygon`,
  },
  {
    package: 'dsh-invest-provider-twelvedata',
    title: { zh: 'Twelve Data 美股 / 外汇', en: 'Twelve Data US / FX' },
    group: 'global-equity',
    order: 13,
    chips: ['quote', 'catalog'],
    summary: { zh: '美股与外汇的分钟至日线 K 线；需 API Key，免费档 8 credits/分钟。', en: 'US and FX intraday-to-daily bars; API key required, free tier 8 credits/min.' },
    coverage: { zh: '美股与 1399 个外汇货币对；目录、1 / 5 / 15 / 30 / 60 分钟与日线（不复权）', en: 'US equities and 1399 FX pairs; directories, 1/5/15/30/60-minute and daily bars (unadjusted)' },
    docs: `${REPO}/integrations/dsh-invest-provider-twelvedata`,
  },
  {
    package: 'dsh-invest-provider-alpaca',
    title: { zh: 'Alpaca 美股', en: 'Alpaca US' },
    group: 'global-equity',
    order: 14,
    chips: ['quote', 'catalog'],
    summary: { zh: '美股分钟与日线 K 线，附静态蓝筹目录；需双 Key，免费档走 IEX。', en: 'US intraday and daily bars plus a static blue-chip directory; two keys required, free tier uses IEX.' },
    coverage: { zh: '美股；静态蓝筹目录、1 / 5 / 15 / 30 / 60 分钟与日线（不复权）', en: 'US equities; static blue-chip directory, 1/5/15/30/60-minute and daily bars (unadjusted)' },
    docs: `${REPO}/integrations/dsh-invest-provider-alpaca`,
  },
  {
    package: 'dsh-invest-provider-tiingo',
    title: { zh: 'Tiingo 美股 / 外汇', en: 'Tiingo US / FX' },
    group: 'global-equity',
    order: 16,
    chips: ['quote', 'catalog'],
    summary: { zh: '美股与外汇的分钟至日线 K 线；需 API Key，免费档 50 次/小时。', en: 'US and FX intraday-to-daily bars; API key required, free tier 50 req/hour.' },
    coverage: { zh: '美股与 290 个外汇货币对；目录、1 / 5 / 15 / 30 / 60 分钟与日线（不复权）', en: 'US equities and 290 FX pairs; directories, 1/5/15/30/60-minute and daily bars (unadjusted)' },
    docs: `${REPO}/integrations/dsh-invest-provider-tiingo`,
  },
  {
    package: 'dsh-invest-provider-finnhub',
    title: { zh: 'Finnhub 美股', en: 'Finnhub US' },
    group: 'global-equity',
    order: 17,
    chips: ['quote', 'catalog', 'detail', 'news', 'profile', 'fundamental', 'filing'],
    summary: { zh: '美股、外汇、加密三个 venue；107 个 dataset 覆盖财报、预期、股东、基金、债券、宏观、公告与 AI。', en: 'Three venues (US equities, FX, crypto) and 107 datasets covering financials, estimates, ownership, funds, bonds, macro, filings and AI.' },
    coverage: { zh: '美股 / 外汇 / 加密；目录、K 线、报价、简况、新闻、财报与一致预期、股东与内部人、ETF/基金/债券、宏观与另类数据、全球公告搜索与 AI Copilot', en: 'US equities / FX / crypto; directory, bars, quotes, profiles, news, financials and estimates, ownership, ETF/fund/bond, macro and alternative data, global filings search and AI Copilot' },
    docs: `${REPO}/integrations/dsh-invest-provider-finnhub`,
    configurable: true,
  },
  {
    package: 'dsh-invest-provider-fmp',
    title: { zh: 'FMP 美股 / 外汇', en: 'FMP US equities / FX' },
    group: 'global-equity',
    order: 10,
    chips: ['quote', 'catalog', 'profile', 'news'],
    summary: { zh: '美股与外汇的日 / 周 / 月 K 线；简况与新闻，需 FMP API Key。', en: 'US and FX daily/weekly/monthly bars; profiles and news, FMP API key required.' },
    coverage: { zh: '美股 EOD、股票 / ETF 目录、1551 个外汇货币对；简况、新闻、指数成分与 ETF 持仓', en: 'US EOD bars, stock/ETF directories, 1551 FX pairs; profiles, news, index constituents and ETF holdings' },
    docs: `${REPO}/integrations/dsh-invest-provider-fmp`,
    configurable: true,
  },
  {
    package: 'dsh-invest-provider-yahoo',
    title: { zh: 'Yahoo 分钟线', en: 'Yahoo intraday' },
    group: 'global-equity',
    order: 15,
    chips: ['quote', 'catalog'],
    summary: { zh: '美股 / 港股 / A 股 / 日股 / 韩股 / 台股 / 印度股的分钟与日线 K 线，附静态蓝筹目录，免 Key。', en: 'US / HK / China / Japan / Korea / Taiwan / India intraday and daily bars plus static blue-chip directories, no key.' },
    coverage: { zh: '美股 / 港股 / A 股 / 日股 / 韩股 / 台股 / 印度股；静态蓝筹目录、1 / 5 / 15 / 30 / 60 分钟与日线（不复权）', en: 'US / HK / China / Japan / Korea / Taiwan / India; static blue-chip directories, 1/5/15/30/60-minute and daily bars (unadjusted)' },
    docs: `${REPO}/integrations/dsh-invest-provider-yahoo`,
  },
  {
    package: 'dsh-invest-provider-twse',
    title: { zh: '台湾证交所', en: 'Taiwan Stock Exchange' },
    group: 'global-equity',
    order: 18,
    chips: ['catalog', 'snapshot'],
    summary: { zh: '台湾上市公司名录、日线与收盘快照；官方开放数据，免 Key。', en: 'TWSE listed companies, daily bars and closing snapshot from official open data; no key needed.' },
    coverage: { zh: '台股四位数代码；上市公司名录、日线（不复权，按月份回翻）与每日收盘快照', en: 'TWSE four-digit codes; listed-company directory, daily bars (unadjusted, month by month) and the daily closing snapshot' },
    docs: `${REPO}/integrations/dsh-invest-provider-twse`,
  },
  {
    package: 'dsh-invest-provider-jpx',
    title: { zh: '东京证交所', en: 'Tokyo Stock Exchange' },
    group: 'global-equity',
    order: 17,
    chips: ['catalog'],
    summary: { zh: '日本上市名录免 Key；日线走 J-Quants，需要 API Key（免费档延迟 12 周）。', en: 'JPX listed companies need no key; daily bars go through J-Quants and need an API key (free plan delayed 12 weeks).' },
    coverage: { zh: '日股四位数代码；プライム / スタンダード / グロース 名录与 J-Quants 日线', en: 'JPX four-digit codes; Prime / Standard / Growth directory and J-Quants daily bars' },
    docs: `${REPO}/integrations/dsh-invest-provider-jpx`,
  },
  {
    package: 'dsh-invest-provider-krx',
    title: { zh: '韩国交易所', en: 'Korea Exchange' },
    group: 'global-equity',
    order: 16,
    chips: ['catalog'],
    summary: { zh: '韩国上市名录免 Key；日线走公共数据门户，需要 DATA_GO_KR_KEY。', en: 'KRX listed companies need no key; daily bars go through the public data portal and need DATA_GO_KR_KEY.' },
    coverage: { zh: '韩股六位代码；유가 / 코스닥 / 코넥스 名录与公共数据门户日线', en: 'KRX six-character codes; KOSPI / KOSDAQ / KONEX directory and public-data-portal daily bars' },
    docs: `${REPO}/integrations/dsh-invest-provider-krx`,
  },
  {
    package: 'dsh-invest-provider-nse',
    title: { zh: '印度国家证券交易所', en: 'National Stock Exchange of India' },
    group: 'global-equity',
    order: 19,
    chips: ['catalog', 'snapshot'],
    summary: { zh: '印度上市名录、日线与收盘快照；官方归档文件，免 Key。', en: 'NSE listed equities, daily bars and closing snapshot from official archive files; no key needed.' },
    coverage: { zh: 'NSE 代码；上市名录、日线（不复权，逐日全市场文件）与最近交易日快照', en: 'NSE symbols; listed-equity directory, daily bars (unadjusted, from the per-day market file) and the latest-session snapshot' },
    docs: `${REPO}/integrations/dsh-invest-provider-nse`,
  },
  {
    package: 'dsh-invest-provider-futu',
    title: { zh: 'Futu 本地网关', en: 'Futu local gateway' },
    group: 'global-equity',
    order: 22,
    chips: ['quote', 'catalog'],
    summary: { zh: '通过本机 FutuOpenD 取港股 / 美股 / A 股 K 线，附静态蓝筹目录；需要 OpenD 与行情权限。', en: 'HK/US/CN bars plus static blue-chip directories through a local FutuOpenD; needs OpenD and quote entitlement.' },
    coverage: { zh: '港股 / 美股 / 沪股 / 深股；静态蓝筹目录、1 / 5 / 15 / 30 / 60 分钟与日线（不复权）', en: 'HK / US / Shanghai / Shenzhen; static blue-chip directories, 1/5/15/30/60-minute and daily bars (unadjusted)' },
    docs: `${REPO}/integrations/dsh-invest-provider-futu`,
  },
  {
    package: 'dsh-invest-provider-longbridge',
    title: { zh: '长桥 港股/美股', en: 'Longbridge HK/US' },
    group: 'global-equity',
    order: 20,
    chips: ['quote', 'catalog', 'trading'],
    summary: { zh: '港股/美股行情、静态蓝筹目录、账户与交易；需要长桥凭据。', en: 'HK/US quotes, a static blue-chip directory, accounts and trading; Longbridge credentials required.' },
    coverage: { zh: '港股 / 美股 / 新加坡行情与静态目录；账户与交易执行', en: 'HK / US / Singapore quotes and static directory; accounts and trade execution' },
    docs: `${REPO}/integrations/dsh-invest-provider-longbridge`,
    configurable: true,
  },
  {
    package: 'dsh-invest-provider-binance',
    title: { zh: 'Binance 行情与交易', en: 'Binance market & trading' },
    group: 'crypto',
    order: 10,
    chips: ['quote', 'snapshot', 'detail', 'trading'],
    summary: { zh: '加密现货/永续 K 线、24h 快照与盘口；可接实盘或测试网账户下单。', en: 'Crypto spot/perpetual bars, 24h snapshots and depth; connect a live or testnet account to trade.' },
    coverage: { zh: '现货、USDⓈ-M 永续、COIN-M；K 线、24h 快照、详情与交易', en: 'Spot, USDⓈ-M perpetuals, COIN-M; bars, 24h snapshots, detail and trading' },
    docs: `${REPO}/integrations/dsh-invest-provider-binance`,
    configurable: true,
  },
  {
    package: 'dsh-invest-provider-ccxt',
    title: { zh: 'CCXT 多交易所', en: 'CCXT exchanges' },
    group: 'crypto',
    order: 20,
    chips: ['quote', 'catalog', 'trading'],
    summary: { zh: 'CCXT 接入的加密交易所；精选 6 家，长尾自动发现。', en: 'Crypto exchanges through CCXT; six curated venues plus long-tail discovery.' },
    coverage: { zh: '精选 6 家 + 运行时发现的长尾交易所；目录、K 线、盘口与交易', en: 'Six curated exchanges plus long-tail venues discovered at runtime; directory, bars, depth and trading' },
    docs: `${REPO}/integrations/dsh-invest-provider-ccxt`,
    configurable: true,
  },
  {
    package: 'dsh-invest-provider-coingecko',
    title: { zh: 'CoinGecko 币种资料', en: 'CoinGecko profiles' },
    group: 'crypto',
    order: 30,
    chips: ['profile'],
    summary: { zh: '币种简介、市场数据与相关链接；免 Key。', en: 'Coin profiles, market data and links; no key needed.' },
    coverage: { zh: '币种概况、市场数据与相关链接', en: 'Coin overview, market data and links' },
    docs: `${REPO}/integrations/dsh-invest-provider-coingecko`,
    configurable: true,
  },
  {
    package: 'dsh-invest-provider-polymarket',
    title: { zh: 'Polymarket 预测市场', en: 'Polymarket' },
    group: 'prediction',
    order: 10,
    chips: ['quote', 'catalog', 'profile'],
    summary: { zh: '事件合约价格的目录、K 线与简况；只读。', en: 'Event-contract price directory, bars and profiles; read-only.' },
    coverage: { zh: '事件合约；价格 K 线、目录与简况（只读，不含下单）', en: 'Event contracts; price bars, directory and profiles (read-only, no orders)' },
    docs: `${REPO}/integrations/dsh-invest-provider-polymarket`,
  },
  {
    package: 'dsh-invest-provider-kalshi',
    title: { zh: 'Kalshi 预测市场', en: 'Kalshi' },
    group: 'prediction',
    order: 20,
    chips: ['quote', 'catalog'],
    summary: { zh: '事件合约的目录、价格 K 线与报价；只读，免 Key。', en: 'Event-contract directory, price bars and quotes; read-only, no key needed.' },
    coverage: { zh: 'Kalshi 事件合约：目录、1 小时 / 日线价格 K 线与最新买一卖一（只读，不含下单）', en: 'Kalshi event contracts: directory, 1h/daily price bars and top-of-book quotes (read-only, no orders)' },
    docs: `${REPO}/integrations/dsh-invest-provider-kalshi`,
  },
  {
    package: 'dsh-invest-provider-fortytwo',
    title: { zh: '42.space', en: '42.space' },
    group: 'prediction',
    order: 30,
    chips: ['quote', 'catalog'],
    summary: { zh: '事件结果代币的目录、USDT 价格 K 线与简况；只读。', en: 'Event outcome-token directory, USDT price bars and profiles; read-only.' },
    coverage: { zh: '42.space 事件结果代币：目录、价格 K 线与报价（只读，不含链上下单）', en: '42.space event outcome tokens: directory, price bars and quotes (read-only, no on-chain orders)' },
    docs: `${REPO}/integrations/dsh-invest-provider-fortytwo`,
  },
  {
    package: 'dsh-invest-provider-cninfo',
    title: { zh: '巨潮资讯公告', en: 'CNINFO filings' },
    group: 'news',
    order: 10,
    chips: ['filing'],
    summary: { zh: '沪深京上市公司公告；按标的检索。', en: 'Listed-company filings for Shanghai/Shenzhen/Beijing; searchable by symbol.' },
    coverage: { zh: '沪深京上市公司公告；按标的检索', en: 'Listed-company filings for Shanghai/Shenzhen/Beijing; searchable by symbol' },
    docs: `${REPO}/integrations/dsh-invest-provider-cninfo`,
  },
  {
    package: 'dsh-invest-provider-sec',
    title: { zh: 'SEC EDGAR 公告', en: 'SEC EDGAR filings' },
    group: 'news',
    order: 40,
    chips: ['filing'],
    summary: { zh: '美股上市公司公告与 XBRL 单指标；免 Key。', en: 'US listed-company filings plus single-concept XBRL; no key needed.' },
    coverage: { zh: '10-K/10-Q/8-K 等申报列表（详情面板公告 tab）与 companyconcept 单指标序列', en: '10-K/10-Q/8-K filing list (detail announcements tab) and companyconcept series' },
    docs: `${REPO}/integrations/dsh-invest-provider-sec`,
  },
  {
    package: 'dsh-invest-provider-coindesk',
    title: { zh: 'CoinDesk 加密资讯', en: 'CoinDesk news' },
    group: 'news',
    order: 20,
    chips: ['news'],
    summary: { zh: '加密新闻 RSS；免 Key。', en: 'Crypto news RSS; no key needed.' },
    coverage: { zh: '加密新闻 RSS；免 Key', en: 'Crypto news RSS; no key needed' },
    docs: `${REPO}/integrations/dsh-invest-provider-coindesk`,
  },
  {
    package: 'dsh-invest-provider-theblock',
    title: { zh: 'The Block 加密资讯', en: 'The Block news' },
    group: 'news',
    order: 30,
    chips: ['news'],
    summary: { zh: '加密新闻 RSS；免 Key。', en: 'Crypto news RSS; no key needed.' },
    coverage: { zh: '加密新闻 RSS；免 Key', en: 'Crypto news RSS; no key needed' },
    docs: `${REPO}/integrations/dsh-invest-provider-theblock`,
  },
  {
    package: 'dsh-invest-provider-federal-reserve',
    title: { zh: '美联储利率数据', en: 'Federal Reserve rates' },
    group: 'macro',
    order: 10,
    chips: ['snapshot'],
    summary: { zh: '美国国债收益率曲线与 SOFR/EFFR 日频利率；免 Key。', en: 'US Treasury yield curve plus daily SOFR/EFFR; no key needed.' },
    coverage: { zh: 'H.15 国债收益率（1m–30y，按期限取一列）与纽约联储 SOFR/EFFR', en: 'H.15 Treasury yields (1m–30y, one maturity per read) and NY Fed SOFR/EFFR' },
    docs: `${REPO}/integrations/dsh-invest-provider-federal-reserve`,
  },
  {
    package: 'dsh-invest-provider-forex-factory',
    title: { zh: '财经日历', en: 'Economic calendar' },
    group: 'macro',
    order: 40,
    chips: ['snapshot'],
    summary: { zh: 'Forex Factory 本周财经日历（影响级别 / 预期 / 前值）；免 Key。', en: 'Forex Factory weekly economic calendar with impact, forecast and previous; no key needed.' },
    coverage: { zh: '本周经济事件：时间、国家、影响级别、预期与前值', en: 'This week’s economic events: time, country, impact, forecast and previous' },
    docs: `${REPO}/integrations/dsh-invest-provider-forex-factory`,
  },
  {
    package: 'dsh-invest-provider-ecb',
    title: { zh: '欧洲央行数据', en: 'ECB' },
    group: 'macro',
    order: 20,
    chips: ['quote', 'catalog', 'snapshot'],
    summary: { zh: '欧元区收益率曲线、关键利率、HICP 同比与欧元参考汇率；免 Key。', en: 'Euro-area yield curve, key rates, HICP inflation and euro reference rates; no key needed.' },
    coverage: { zh: 'AAA 收益率曲线（2Y/5Y/10Y）、关键利率（MRO/DFR/MLF）、HICP 同比，以及 ecb.fx 的欧元直盘/交叉盘日线', en: 'AAA yield curve (2Y/5Y/10Y), key rates (MRO/DFR/MLF), HICP annual rate, and ecb.fx daily euro pairs/crosses' },
    docs: `${REPO}/integrations/dsh-invest-provider-ecb`,
  },
  {
    package: 'dsh-invest-provider-bis',
    title: { zh: '国际清算银行数据', en: 'BIS' },
    group: 'macro',
    order: 30,
    chips: ['fundamental'],
    summary: { zh: '央行政策利率、信贷缺口、房价与实际有效汇率；免 Key。', en: 'Policy rates, credit gap, house prices and real effective exchange rates; no key needed.' },
    coverage: { zh: 'BIS SDMX：WS_CBPOL / WS_CREDIT_GAP / WS_SPP / WS_EER，按经济体取序列', en: 'BIS SDMX: WS_CBPOL / WS_CREDIT_GAP / WS_SPP / WS_EER, one economy per read' },
    docs: `${REPO}/integrations/dsh-invest-provider-bis`,
  },
  {
    package: 'dsh-invest-provider-cboe',
    title: { zh: 'Cboe 波动率指数', en: 'Cboe volatility indices' },
    group: 'global-equity',
    order: 30,
    chips: ['index', 'catalog'],
    summary: { zh: 'VIX / VVIX / SKEW 等指数日线，附六个指数的目录；免 Key。', en: 'Daily bars for VIX, VVIX, SKEW and peers with a six-index directory; no key needed.' },
    coverage: { zh: 'Cboe 指数的目录与日线 OHLC（VIX 1990 起），以及最新截面', en: 'Cboe index directory and daily OHLC (VIX since 1990), plus a latest snapshot' },
    docs: `${REPO}/integrations/dsh-invest-provider-cboe`,
  },
  {
    package: 'dsh-invest-provider-worldbank',
    title: { zh: 'World Bank 商品价格', en: 'World Bank commodity prices' },
    group: 'futures',
    order: 20,
    chips: ['fundamental'],
    summary: { zh: 'Pink Sheet 商品月度价（1960 起，70+ 品种）；免 Key。', en: 'Pink Sheet monthly commodity prices (since 1960, 70+ commodities); no key needed.' },
    coverage: { zh: '商品月度价与 2010=100 指数；按组/品种/月份区间取', en: 'Monthly commodity prices and 2010=100 indices; by group, commodity and month range' },
    docs: `${REPO}/integrations/dsh-invest-provider-worldbank`,
  },
  {
    package: 'dsh-invest-provider-cftc',
    title: { zh: 'CFTC 持仓报告', en: 'CFTC Commitments of Traders' },
    group: 'futures',
    order: 10,
    chips: ['rank'],
    summary: { zh: '期货持仓周报：商业 / 非商业 / 管理基金的多空与周变化；免 Key。', en: 'Weekly futures positioning: commercial, non-commercial and managed-money long/short; no key needed.' },
    coverage: { zh: '美国期货与金融期货的持仓报告（legacy / disaggregated / TFF），按市场名检索', en: 'US futures and financial-futures positioning (legacy / disaggregated / TFF), searchable by market name' },
    docs: `${REPO}/integrations/dsh-invest-provider-cftc`,
  },
  {
    package: 'dsh-invest-provider-cffex',
    title: { zh: '中金所期货数据', en: 'CFFEX futures data' },
    group: 'futures',
    order: 30,
    chips: ['snapshot', 'rank'],
    summary: { zh: '中金所期货 / 期权日行情与会员持仓排名；免 Key。', en: 'Daily CFFEX futures and options quotes plus member position ranking; no key needed.' },
    coverage: { zh: '某交易日的全部期货与期权合约（含 Delta），以及成交量 / 持买单 / 持卖单前 20 名', en: 'All futures and options contracts for a trading day (with Delta) plus the top-20 volume, long and short members' },
    docs: `${REPO}/integrations/dsh-invest-provider-cffex`,
  },
  {
    package: 'dsh-invest-provider-shfe',
    title: { zh: '上期所期货数据', en: 'SHFE futures data' },
    group: 'futures',
    order: 31,
    chips: ['snapshot', 'rank'],
    summary: { zh: '上期所期货 / 期权日行情与会员持仓排名；免 Key。', en: 'Daily SHFE futures and options quotes plus member position ranking; no key needed.' },
    coverage: { zh: '某交易日的期货与期权合约（含 Delta）、会员持仓前 20 名；上期能源的品种归隔壁包', en: 'Futures and options for a trading day (with Delta), top-20 member positions; INE products live in their own package' },
    docs: `${REPO}/integrations/dsh-invest-provider-shfe`,
  },
  {
    package: 'dsh-invest-provider-ine',
    title: { zh: '上期能源期货数据', en: 'INE futures data' },
    group: 'futures',
    order: 32,
    chips: ['snapshot', 'rank'],
    summary: { zh: '上期能源（INE）期货 / 期权日行情与会员持仓排名；免 Key。', en: 'Daily INE futures and options quotes plus member position ranking; no key needed.' },
    coverage: { zh: '原油 / 低硫燃料油 / 20 号胶 / 国际铜 / 集运指数的日行情、期权与持仓排名', en: 'Daily quotes, options and member positions for crude, low-sulphur fuel oil, TSR20, international copper and container freight' },
    docs: `${REPO}/integrations/dsh-invest-provider-ine`,
  },
  {
    package: 'dsh-invest-provider-czce',
    title: { zh: '郑商所期货数据', en: 'CZCE futures data' },
    group: 'futures',
    order: 33,
    chips: ['snapshot', 'rank'],
    summary: { zh: '郑商所期货 / 期权日行情与会员持仓排名；免 Key。', en: 'Daily CZCE futures and options quotes plus member position ranking; no key needed.' },
    coverage: { zh: '某交易日的期货与期权合约（含 Delta 与隐含波动率）、品种级与合约级持仓前 20 名', en: 'Futures and options for a trading day (with Delta and implied volatility), top-20 members at product and contract level' },
    docs: `${REPO}/integrations/dsh-invest-provider-czce`,
  },
  {
    package: 'dsh-invest-provider-defillama',
    title: { zh: 'DeFiLlama', en: 'DeFiLlama' },
    group: 'crypto',
    order: 40,
    chips: ['fundamental'],
    summary: { zh: 'DeFi 链 TVL、单链历史与稳定币流通量；免 Key。', en: 'DeFi chain TVL, per-chain history and stablecoin supply; no key needed.' },
    coverage: { zh: '426 条链的最新 TVL、单链历史序列（按天）与稳定币市值', en: 'Latest TVL for 426 chains, per-chain daily history and stablecoin supply' },
    docs: `${REPO}/integrations/dsh-invest-provider-defillama`,
  },
  {
    package: 'dsh-invest-provider-dexscreener',
    title: { zh: 'DexScreener', en: 'DexScreener' },
    group: 'crypto',
    order: 50,
    chips: ['quote'],
    summary: { zh: '按关键词搜 DEX 交易对（价格 / 流动性 / 24h 量）；免 Key。', en: 'Search DEX pairs by keyword with price, liquidity and 24h volume; no key needed.' },
    coverage: { zh: '跨链 DEX 交易对的即时快照（价格、涨跌、流动性、成交额）', en: 'Instant snapshots of cross-chain DEX pairs (price, change, liquidity, volume)' },
    docs: `${REPO}/integrations/dsh-invest-provider-dexscreener`,
  },
  {
    package: 'dsh-invest-provider-alternative-me',
    title: { zh: '加密恐慌贪婪指数', en: 'Crypto Fear & Greed' },
    group: 'crypto',
    order: 60,
    chips: ['snapshot'],
    summary: { zh: 'Alternative.me 的 0–100 情绪指数日序列；免 Key。', en: 'Alternative.me 0–100 sentiment index daily series; no key needed.' },
    coverage: { zh: '加密恐慌贪婪指数（最新值 + 历史序列，0–100）', en: 'Crypto Fear & Greed index (latest value plus history, 0–100)' },
    docs: `${REPO}/integrations/dsh-invest-provider-alternative-me`,
  },
  {
    package: 'dsh-invest-provider-blockchain-com',
    title: { zh: 'Blockchain.com 链上数据', en: 'Blockchain.com on-chain' },
    group: 'crypto',
    order: 70,
    chips: ['fundamental'],
    summary: { zh: 'BTC 链上统计与历史图表（价格 / 算力 / 交易数）；免 Key。', en: 'BTC on-chain stats and historical charts (price, hash rate, transactions); no key needed.' },
    coverage: { zh: 'BTC 网络快照（币价、算力、交易数、总供给）与常用图表序列', en: 'BTC network snapshot (price, hash rate, tx count, supply) plus common chart series' },
    docs: `${REPO}/integrations/dsh-invest-provider-blockchain-com`,
  },
  {
    package: 'dsh-invest-provider-openfigi',
    title: { zh: 'OpenFIGI 标识映射', en: 'OpenFIGI mapping' },
    group: 'global-equity',
    order: 40,
    chips: ['catalog'],
    summary: { zh: 'TICKER / ISIN / CUSIP / SEDOL → FIGI 的标识映射；免 Key。', en: 'Identifier mapping from TICKER, ISIN, CUSIP or SEDOL to FIGI; no key needed.' },
    coverage: { zh: '证券标识映射（FIGI / 交易所代码 / 证券类型），用于跨源对账', en: 'Security identifier mapping (FIGI, exchange code, security type) for cross-source reconciliation' },
    docs: `${REPO}/integrations/dsh-invest-provider-openfigi`,
  },
  {
    package: 'dsh-invest-provider-sina',
    title: { zh: '新浪全球行情与期货', en: 'Sina global quotes & futures' },
    group: 'discovery',
    order: 10,
    chips: ['quote', 'catalog', 'snapshot'],
    summary: { zh: '全球指数、期货、贵金属与可转债快照，期货连续合约日线，以及 A 股复权因子；免 Key。', en: 'Snapshots of global indices, futures, metals and convertibles, futures continuous-contract daily bars, and A-share adjustment factors; no key needed.' },
    coverage: { zh: '上证、恒生、纳指、韩综、日经、布伦特、纽约金的实时快照；另含港股、期货、贵金属、可转债与指数成分、ETF 期权链；sina.futures 提供连续合约的目录与日/周/月 K 线；sina:adjust-factor 给个股 / 基金的 qfq / hfq 因子序列', en: 'Live snapshots of SSE, Hang Seng, Nasdaq, KOSPI, Nikkei, Brent and NY gold; plus HK, futures, metals, convertibles, index constituents and the ETF option chain; sina.futures adds catalog and daily/weekly/monthly continuous-contract bars; sina:adjust-factor gives stock/fund qfq/hfq factor series' },
    docs: `${REPO}/integrations/dsh-invest-provider-sina`,
  },
  {
    package: 'dsh-invest-provider-viben',
    title: { zh: 'Viben 社区', en: 'Viben community' },
    group: 'discovery',
    order: 20,
    chips: ['community'],
    // 没有 venue、也没有注册 dataset：数据走自己的 `/dsh-invest-viben/*` 路由；账号登录与
    // 三个首页 tab 都经 `ctx.investHome` 注入。
    summary: { zh: '社区账号登录（GitHub / Google / 邮箱）与关注 / 推荐 / 热榜三个首页 tab；匿名可读。', en: 'Community sign-in (GitHub / Google / email) and following / recommendations / hot list home tabs; readable anonymously.' },
    coverage: { zh: '账号登录（OAuth：GitHub / Google，或邮箱）+ 首页的关注 / 推荐 / 热榜；数据走本包自己的路由，不注册 invest 数据面', en: 'Account sign-in (GitHub / Google OAuth or email) plus the following / recommendations / hot list home tabs; served by the package’s own routes, no invest data surface registered' },
    docs: `${REPO}/integrations/dsh-invest-provider-viben`,
    appOnly: true,
  },
  {
    package: 'dsh-invest-provider-tdx',
    title: { zh: '通达信盘后包', en: 'TDX daily package' },
    group: 'a-share',
    order: 12,
    chips: ['snapshot'],
    summary: { zh: '某交易日沪深北全部证券的日线（含成交额）；免 Key。', en: 'Every Shanghai, Shenzhen and Beijing listing for one session, with turnover; no key needed.' },
    coverage: { zh: '一个 zip 里拿到全市场开高低收、成交量与成交额，用于按日回填与截面筛选', en: 'One zip covers the whole market OHLC, volume and turnover for a session; used for daily backfill and cross-section screens' },
    docs: `${REPO}/integrations/dsh-invest-provider-tdx`,
  },
  {
    package: 'dsh-invest-provider-hkex',
    title: { zh: '港交所南北向统计', en: 'HKEX Stock Connect stats' },
    group: 'a-share',
    order: 65,
    chips: ['snapshot', 'rank'],
    summary: { zh: '沪深股通与港股通的日度成交额 / 笔数与十大活跃股；免 Key。', en: 'Daily northbound and southbound turnover, trade counts and top active stocks; no key needed.' },
    coverage: { zh: '官方权威北向口径（同花顺盘中序列已不可靠）与南向口径，各带活跃股榜单；北向人民币、南向港元', en: 'Authoritative northbound and southbound figures, each with the top active list; CNY northbound, HKD southbound' },
    docs: `${REPO}/integrations/dsh-invest-provider-hkex`,
  },
  {
    package: 'dsh-invest-provider-sws',
    title: { zh: '申万行业分类史', en: 'Shenwan industry history' },
    group: 'a-share',
    order: 66,
    chips: ['fundamental'],
    summary: { zh: '申万行业归属的变迁史，用来消除历史研究的前视偏差；免 Key。', en: 'Shenwan industry assignment history, removing look-ahead bias in backtests; no key needed.' },
    coverage: { zh: '每只股票每次行业调整一行，含一级 / 二级行业码与该归属的生效日', en: 'One row per adjustment: level-1 and level-2 codes with the date the assignment started' },
    docs: `${REPO}/integrations/dsh-invest-provider-sws`,
  },
  {
    package: 'dsh-invest-provider-gfex',
    title: { zh: '广期所期货数据', en: 'GFEX futures data' },
    group: 'futures',
    order: 34,
    chips: ['snapshot'],
    summary: { zh: '广期所期货与期权日行情；免 Key。', en: 'Daily GFEX futures and options quotes; no key needed.' },
    coverage: { zh: '工业硅 / 碳酸锂 / 多晶硅等品种的合约日行情，期权含 Delta', en: 'Daily contracts for industrial silicon, lithium carbonate, polysilicon and more; options carry Delta' },
    docs: `${REPO}/integrations/dsh-invest-provider-gfex`,
  },
  {
    package: 'dsh-invest-provider-sge',
    title: { zh: '上金所现货', en: 'SGE spot' },
    group: 'futures',
    order: 35,
    chips: ['snapshot'],
    summary: { zh: '上海黄金交易所现货日线；免 Key。', en: 'Shanghai Gold Exchange spot daily bars; no key needed.' },
    coverage: { zh: 'Au99.99 / Au(T+D) / Ag(T+D) 等品种的日线（黄金元/克、白银元/千克）', en: 'Daily bars for Au99.99, Au(T+D), Ag(T+D) and others (gold in CNY/g, silver in CNY/kg)' },
    docs: `${REPO}/integrations/dsh-invest-provider-sge`,
  },
  {
    package: 'dsh-invest-provider-chinabond',
    title: { zh: '中债收益率曲线', en: 'ChinaBond yield curve' },
    group: 'macro',
    order: 50,
    chips: ['snapshot'],
    summary: { zh: '国债 / 商业银行 AAA / 中短期票据 AAA 的收益率曲线；免 Key。', en: 'Treasury, bank AAA and medium-term note AAA yield curves; no key needed.' },
    coverage: { zh: '3 月到 30 年共 8 档期限，按日期取整条曲线', en: 'Eight tenors from 3M to 30Y, one full curve per date' },
    docs: `${REPO}/integrations/dsh-invest-provider-chinabond`,
  },
  {
    package: 'dsh-invest-provider-chinamoney',
    title: { zh: '中国货币网', en: 'CFETS money market & FX' },
    group: 'macro',
    order: 60,
    chips: ['snapshot'],
    summary: { zh: 'FR / FDR 回购定盘利率、SHIBOR 与人民币汇率中间价；免 Key。', en: 'FR/FDR repo fixing rates, SHIBOR and the CNY central parity; no key needed.' },
    coverage: { zh: '全市场（FR）与银银间（FDR）的资金面日频利率；最新一期 SHIBOR（8 个期限）；最新一期人民币汇率中间价（25 个币种）', en: 'Daily funding rates for the whole market (FR) and interbank (FDR), the latest SHIBOR across 8 tenors, and the latest CNY central parity across 25 currencies' },
    docs: `${REPO}/integrations/dsh-invest-provider-chinamoney`,
  },
  {
    package: 'dsh-invest-provider-pbc',
    title: { zh: '人民银行社融与货币供应量', en: 'PBOC financing & money supply' },
    group: 'macro',
    order: 70,
    chips: ['snapshot'],
    summary: { zh: '社融增量（月度，12 列）与 M2 / M1 / M0；免 Key。', en: 'Monthly aggregate financing (12 columns) plus M2/M1/M0; no key needed.' },
    coverage: { zh: '2021 年起逐月社融增量与分项（人民币贷款 / 政府债券 / 企业债券等）；最新一期 M2 / M1 / M0 余额与同比（来自《金融统计数据报告》正文）', en: 'Monthly financing totals and components since 2021 (RMB loans, government bonds, corporate bonds and more); latest M2/M1/M0 balances and YoY from the financial statistics release' },
    docs: `${REPO}/integrations/dsh-invest-provider-pbc`,
  },
  {
    package: 'dsh-invest-provider-nbs',
    title: { zh: '国家统计局月度数据', en: 'NBS monthly data' },
    group: 'macro',
    order: 80,
    chips: ['snapshot'],
    summary: { zh: 'PMI、CPI、PPI 的最新一期；免 Key。', en: "The latest PMI, CPI and PPI; no key needed." },
    coverage: { zh: '最新一期 PMI（50 为荣枯线）与大 / 中 / 小型企业分档；CPI 的全国同比 / 环比与城市/农村/食品/非食品分项；PPI 出厂价与购进价', en: 'The latest PMI (50 is the break-even line) with size buckets, CPI headline and category YoY, and PPI ex-factory and purchase prices' },
    docs: `${REPO}/integrations/dsh-invest-provider-nbs`,
  },
];

/** 六个工作台组件（不是数据源）。 */
export const WORKBENCH_COMPONENTS: readonly ProviderCatalogEntry[] = [
  { package: 'dsh-invest', title: { zh: '投资内核', en: 'Invest core' }, group: 'workbench', order: 10, chips: [], summary: { zh: '投资页、图表库、窗口与数据源服务面。', en: 'Invest page, chart library, windows and the data-source surface.' }, coverage: { zh: '投资页、图表库、窗口与数据源服务面', en: 'Invest page, chart library, windows and the data-source service surface' }, docs: `${REPO}/packages/dsh-invest` },
  { package: 'dsh-invest-home', title: { zh: '首页', en: 'Home' }, group: 'workbench', order: 20, chips: [], summary: { zh: '首页：头像 / 搜索 / 消息与可注入 tablist。', en: 'Home: account/search/messages and an injectable tab list.' }, coverage: { zh: '首页：头像 / 搜索 / 消息与可注入 tablist', en: 'Home: account/search/messages and an injectable tab list' }, docs: `${REPO}/packages/dsh-invest-home` },
  { package: 'dsh-invest-market', title: { zh: '行情', en: 'Market' }, group: 'workbench', order: 30, chips: [], summary: { zh: '行情页：全球 / 指数 / 分时 / 排行 / 热点 / 资讯。', en: 'Market page: global / indices / intraday / rankings / themes / news.' }, coverage: { zh: '行情页：全球 / 指数 / 分时 / 排行 / 热点 / 资讯', en: 'Market page: global / indices / intraday / rankings / themes / news' }, docs: `${REPO}/packages/dsh-invest-market` },
  { package: 'dsh-invest-watchlist', title: { zh: '自选', en: 'Watchlist' }, group: 'workbench', order: 40, chips: [], summary: { zh: '自选主表、分组与表格设置。', en: 'Watchlist table, groups and table settings.' }, coverage: { zh: '自选主表、分组与表格设置', en: 'Watchlist table, groups and table settings' }, docs: `${REPO}/packages/dsh-invest-watchlist` },
  { package: 'dsh-invest-asset', title: { zh: '资产', en: 'Portfolio' }, group: 'workbench', order: 50, chips: [], summary: { zh: '账户 / 策略组合的持仓、敞口与盈亏。', en: 'Holdings, exposure and P&L for accounts and strategy portfolios.' }, coverage: { zh: '账户 / 策略组合的持仓、敞口与盈亏', en: 'Holdings, exposure and P&L for accounts and strategy portfolios' }, docs: `${REPO}/packages/dsh-invest-asset` },
  { package: 'dsh-invest-pine', title: { zh: 'Pine 指标引擎', en: 'Pine engines' }, group: 'workbench', order: 60, chips: [], summary: { zh: 'Pine Script 指标引擎（AGPL-3.0-only）。', en: 'Pine Script indicator engines (AGPL-3.0-only).' }, coverage: { zh: 'Pine Script 指标引擎（AGPL-3.0-only）', en: 'Pine Script indicator engines (AGPL-3.0-only)' }, docs: `${REPO}/packages/dsh-invest-pine` },
];

/** 全部 provider 包名（行页要覆盖它们）。 */
export const ALL_PROVIDER_PACKAGES: readonly string[] = PROVIDER_CATALOG.map((entry) => entry.package);

/** 注册了配置后端、行页里有字段的 provider。 */
export const CONFIGURABLE_PROVIDERS: readonly string[] = PROVIDER_CATALOG
  .filter((entry) => entry.configurable === true)
  .map((entry) => entry.package);

/** 按包名取一条分类；没登记返回 undefined（落到「其它」）。 */
export function catalogEntryOf(packageName: string): ProviderCatalogEntry | undefined {
  return PROVIDER_CATALOG.find((entry) => entry.package === packageName)
    ?? WORKBENCH_COMPONENTS.find((entry) => entry.package === packageName);
}

/** 一个组里的 provider 条目（按 order）。 */
export function catalogOfGroup(group: ProviderGroupId): readonly ProviderCatalogEntry[] {
  return [...PROVIDER_CATALOG, ...WORKBENCH_COMPONENTS]
    .filter((entry) => entry.group === group)
    .sort((left, right) => left.order - right.order);
}
