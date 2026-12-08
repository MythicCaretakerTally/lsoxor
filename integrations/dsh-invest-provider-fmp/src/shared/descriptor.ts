// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * FMP 源的身份与出厂参数。
 *
 * 这些字符串同时出现在三处:注册表 id、`/data/:venue/bars` 的 venue、
 * 图表标的 `FMP` 的前半段。只留一份字面量。
 *
 * @module dsh-invest-provider-fmp/shared/descriptor
 */

/** 注册表 / venue id。不能带连字符:Vela 的 provider 段只认 `[A-Za-z0-9_.]`。 */
export const SOURCE_ID = 'fmp';

/** 插件的 loader 名(诊断/日志前缀都用它)。 */
export const PLUGIN_NAME = 'dsh-invest-provider-fmp';

/** 诊断前缀。 */
export const LOG_PREFIX = `[${PLUGIN_NAME}]`;

/** 设置页显示名(双语)。 */
export const SOURCE_LABEL = { zh: 'FMP 美股', en: 'FMP US Equities' } as const;

/** 一句话说明(设置页的插件数据源列表读它)。 */
export const SOURCE_DESCRIPTION = {
  zh: 'Financial Modeling Prep 美股 EOD(周/月由日线聚合)',
  en: 'Financial Modeling Prep US EOD bars (weekly/monthly aggregated from daily)',
} as const;

/** 设置页的外链:文档与申请 API Key。 */
export const SOURCE_LINKS = [
  { rel: 'docs', url: 'https://site.financialmodelingprep.com/developer/docs' },
  { rel: 'api-key', url: 'https://site.financialmodelingprep.com/developer/docs/dashboard' },
] as const;

/**
 * 端点 origin。
 *
 * FMP 在 2025-08-31 停掉了全部 legacy(`/api/v3/**`)端点,只有 `stable/` 可用;
 * 用旧路径会得到一条 403 + 一句 "Legacy Endpoint"。所以这里没有 v3 的位置。
 */
export const API_BASE = 'https://financialmodelingprep.com/stable';

/** 日线(EOD)路径。 */
export const EOD_PATH = '/historical-price-eod/full';

/** 盘中 K 线路径的周期段(`/historical-chart/<segment>`)。 */
export const INTRADAY_PATH = '/historical-chart';

/** 标的目录(全量)。免费订阅回 402,付费订阅才有。 */
export const STOCK_LIST_PATH = '/stock-list';

/** ETF 目录(全量)。与股票目录同一条判据。 */
export const ETF_LIST_PATH = '/etf-list';

/**
 * 免费订阅也能读的三个「活跃榜」。
 *
 * 它们不是全量目录(各 50 条),但**没有** `stock-list` 的 402 —— 于是免费 Key
 * 至少还能让图表的选择器有东西可搜。名字里的 `most-actives` 是 FMP 的说法。
 */
export const ACTIVE_LIST_PATHS = [
  '/most-actives',
  '/biggest-gainers',
  '/biggest-losers',
] as const;

/**
 * 默认的凭据**引用名**(不是值)。
 *
 * 与宿主 `ctx.credentials` 的约定一致:设置里放引用名,值由凭据域/启动环境持有。
 * 用户把它改成别的名字时,我们只负责把那个名字交给 `resolve`。
 */
export const DEFAULT_API_KEY_ENV = 'FMP_API_KEY';

/**
 * 公司资料端点(stable `profile`)。
 *
 * 一个 symbol 一行:`companyName` / `industry` / `ceo` / `website` / `description` /
 * `ipoDate` / `marketCap` 都在里面 —— 这正是详情面板「简况」要的东西,不必再拼
 * `key-executives` 之类的高频端点。
 */
export const PROFILE_PATH = '/profile';

/**
 * 个股新闻端点(stable `news/stock`)。
 *
 * `symbols` 必填,`page` 从 0 起、`limit` 是每页条数。`news/stock-latest` 是「全市
 * 场最新」,与某只标的无关,所以不用它。
 */
export const NEWS_PATH = '/news/stock';

/** 详情面板「来源」处显示的名字(zh 带限定,en 用短名)。 */
export const DETAIL_LABEL = { zh: 'FMP 美股', en: 'FMP' } as const;

/**
 * 由日线交付的周期。
 *
 * 只有 `D` 是 FMP 的原生周期;周/月由本包从日线聚合(与 sse/szse 同一套规则),
 * 不依赖上游的周期参数。
 */
export const DAILY_TIMEFRAMES = ['D', 'W', 'M'] as const;

/**
 * 盘中周期。
 *
 * FMP 的 `/historical-chart/*` 在免费订阅上一律回 402,而订阅等级在 venue 里
 * **看不出来**(要打一次才知道)。所以这些周期由配置的 `intraday` 在**注册期**
 * 决定是否写进 caps:写进去就一定取得到(否则上游 402),没写进去核心会在校验层
 * 挡掉。改开关需要重新加载插件。
 */
export const INTRADAY_TIMEFRAMES = ['1', '5', '15', '30', '60', '240'] as const;

/** 全部周期(盘中在上、与 Vela 的周期顺序一致)。 */
export const ALL_TIMEFRAMES = [...INTRADAY_TIMEFRAMES, ...DAILY_TIMEFRAMES] as const;

/**
 * 单次能返回的根数上限。
 *
 * 与核心传输层的 `MAX_LIMIT`(5000)对齐:上游按 `from/to` 给整段,本包再按窗口裁。
 */
export const MAX_LIMIT = 5000;

/**
 * 湖里的市场类型,与 `ctx.invest` 的 `marketType` 同一取值。
 *
 * FMP 的 EOD 覆盖股票、ETF、指数与部分国际代码,但都没有「资产类别」字段可判;
 * 目录里能确定的只有「这是一个可交易的美股标的」。
 */
export const LAKE_MARKET_TYPE = 'stock';

/**
 * 日志里的凭据来源:只报「从哪来」,永不回显值 —— 日志会被用户贴进 issue。
 */
export function credentialSourceLabel(
  config: { readonly literalApiKey?: string; readonly credentialRef: string },
): string {
  return config.literalApiKey === undefined
    ? `凭据/环境 ${config.credentialRef === '' ? '(未配置)' : config.credentialRef}`
    : '配置明文 apiKey';
}
