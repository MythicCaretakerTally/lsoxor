// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 腾讯源的身份与出厂参数。
 *
 * 这些字符串同时出现在三处:注册表 id、`/data/:venue/bars` 的 venue、
 * 图表标的 `TENCENT` 的前半段。只留一份字面量。
 *
 * @module dsh-invest-provider-tencent-finance/shared/descriptor
 */

/** 注册表 / venue id。不能带连字符:Vela 的 provider 段只认 `[A-Za-z0-9_.]`。 */
export const SOURCE_ID = 'tencent';

/** 设置页显示名(双语)。 */
export const SOURCE_LABEL = { zh: '腾讯行情', en: 'Tencent Finance' } as const;

/** 一句话说明(设置页的插件数据源列表读它)。 */
export const SOURCE_DESCRIPTION = {
  zh: '腾讯 A 股 / 指数公开 K 线(前复权)',
  en: 'Tencent A-share / index public K-lines (forward-adjusted)',
} as const;

/**
 * 日/周/月 K 线(`newfqkline/get`)的首选 origin。
 *
 * 腾讯的 WAF 会在 `ifzq.gtimg.cn` 与 `web.ifzq.gtimg.cn` 之间**来回切**:
 * 2026-11-16 是 `ifzq` 回 501、`web.ifzq` 回 200;2026-11-17 反过来
 * (`web.ifzq` 回 501,`ifzq` 回 200)。所以这里只定首选,真正请求走
 * `fetchWithHostFallback`:被 WAF 的 501/403 或网络错误就换另一台,并把
 * 能用的那台记在进程里。
 */
export const DAILY_BASE_URL = 'https://ifzq.gtimg.cn';

/** 日/周/月 K 线的备用 origin(见 {@link DAILY_BASE_URL} 的翻转记录)。 */
export const DAILY_FALLBACK_URL = 'https://web.ifzq.gtimg.cn';

/**
 * 第三台:K 线的网页代理网关。
 *
 * 门面(WAF)会把两台 `ifzq` 主机同时挡成 501(2026-11-26 起实测如此),而网关
 * 同路径同样报文,只是前缀不同(`/ifzqgtimg`)。排行目录本来就走这台主机,
 * 所以它不是新引入的依赖。
 */
export const KLINE_GATEWAY_URL = 'https://proxy.finance.qq.com/ifzqgtimg';

/**
 * 分钟 K 线(`mkline`)的首选 origin。
 *
 * `web.ifzq.gtimg.cn` 的 `mkline` 会 301 到 `web3.ifzq.gtimg.cn`,而后者在当前
 * 网络 TLS 握手失败;`ifzq.gtimg.cn` 的 `mkline` 是 200。主备与日线共用同一对
 * 主机(同一份 WAF),但偏好在各自端点下分开记。
 */
export const MINUTE_BASE_URL = 'https://ifzq.gtimg.cn';

/** 单次请求的根数上限:腾讯一次最多给约 320 根。 */
export const MAX_LIMIT = 320;
