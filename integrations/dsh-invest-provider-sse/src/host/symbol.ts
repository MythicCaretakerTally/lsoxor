// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 上交所 ETF 代码归一化。
 *
 * 用户会写裸 6 位(`510050`)或带前缀(`sh510050` / `SH510050`),这里只做一件事:
 * 把两种写法折成裸 6 位代码。
 *
 * 只认**沪市 ETF 的代码段**:实测上交所「ETF 基金列表」(2026-11-02,923 条)的
 * 代码全部落在 51 / 52 / 53 / 55 / 56 / 58 六个前缀里(51:425、56:267、58:151、
 * 52:54、53:14、55:12)。把 `600519`(沪市股票)、`159915`(深市 ETF)、
 * `501xxx`(沪市 LOF,不在这份 ETF 目录里)也收进来的话,这个源会静默变成第二个
 * A 股 / LOF 源 —— 手写代码能出图、目录里搜不到,是最难排查的一种不一致。
 * 实测 501050 / 502010 在上游 `dayk` 是有数据的,所以这是**本源的覆盖范围**决定,
 * 不是上游拿不到。
 *
 * 目录解析用同一个 {@link isSseEtfCode} 过滤,所以「accepts 认的」与「列表里有的」
 * 是同一只筛子。
 *
 * `sz` 前缀同样拒绝:带深市前缀的代码不可能是上交所的标的。
 *
 * @module dsh-invest-provider-sse/host/symbol
 */

/**
 * 沪市 ETF 的代码段。
 *
 * 依据是目录本身的实测分布,不是猜的市场规则;新代码段出现时这里要跟着改,
 * 在那之前上游会把该代码拒成 `not-covered`,而不是悄悄给出别的品种。
 */
const ETF_PREFIXES: readonly string[] = ['51', '52', '53', '55', '56', '58'];

/** 显式前缀(大小写不敏感),只认 `sh`。 */
const EXPLICIT = /^sh(\d{6})$/;

/** 裸 6 位代码。 */
const BARE = /^\d{6}$/;

/**
 * 这个 6 位代码是不是沪市 ETF。
 * @param code - 裸 6 位代码。
 * @returns 是否落在 {@link ETF_PREFIXES} 里。
 */
export function isSseEtfCode(code: string): boolean {
  return BARE.test(code) && ETF_PREFIXES.some((prefix) => code.startsWith(prefix));
}

/**
 * 把用户写法折成裸 6 位代码。
 * @param raw - `510050` / `sh510050` / `SH510050`。
 * @returns 上交所 ETF 代码;不是这个源的覆盖范围时为 undefined。
 */
export function sseCodeOf(raw: string): string | undefined {
  const text = raw.trim().toLowerCase();
  const explicit = EXPLICIT.exec(text);
  const code = explicit === null ? (BARE.test(text) ? text : undefined) : explicit[1];
  return code === undefined || !isSseEtfCode(code) ? undefined : code;
}
