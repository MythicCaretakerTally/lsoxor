// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 深交所 ETF 代码归一化。
 *
 * 用户会写裸 6 位(`159915`)或带前缀(`sz159915` / `SZ159915`),所以这里只做一件事:
 * 把两种写法折成裸 6 位代码。
 *
 * 只认**深市 ETF 的代码段**:实测深交所「ETF列表」(CATALOGID=1945,770 条)
 * 的代码全部落在 `158` 与 `159` 两个前缀里(`158xxx` 是新代码段,`159xxx` 是
 * 传统 ETF 段)。把 `600519`(沪市股票)、`510050`(沪市 ETF)、`16xxxx`(深市 LOF,
 * 不在这份 ETF 目录里)也收进来的话,这个源会静默变成第二个 A 股/LOF 源 ——
 * 手写代码能出图、目录里搜不到,是最难排查的一种不一致。
 *
 * `sh` 前缀同样拒绝:带沪市前缀的代码不可能是深交所的标的。
 *
 * @module dsh-invest-provider-szse/host/symbol
 */

/**
 * 深市 ETF 的代码段。
 *
 * 依据是目录本身的实测分布(158/159),不是猜的市场规则;目录解析用同一个
 * {@link isSzseEtfCode} 过滤,所以「accepts 认的」与「列表里有的」是同一只筛子。
 */
const ETF_PREFIXES: readonly string[] = ['158', '159'];

/** 显式前缀(大小写不敏感),只认 `sz`。 */
const EXPLICIT = /^sz(\d{6})$/;

/** 裸 6 位代码。 */
const BARE = /^\d{6}$/;

/**
 * 这个 6 位代码是不是深市 ETF。
 * @param code - 裸 6 位代码(调用方已保证是 6 位数字)。
 * @returns 是否落在 {@link ETF_PREFIXES} 里。
 */
export function isSzseEtfCode(code: string): boolean {
  return BARE.test(code) && ETF_PREFIXES.some((prefix) => code.startsWith(prefix));
}

/**
 * 把用户写法折成裸 6 位代码。
 * @param raw - `159915` / `sz159915` / `SZ159915`。
 * @returns 深市 ETF 代码;不是这个源的覆盖范围时为 undefined。
 */
export function szseCodeOf(raw: string): string | undefined {
  const text = raw.trim().toLowerCase();
  const explicit = EXPLICIT.exec(text);
  const code = explicit === null ? (BARE.test(text) ? text : undefined) : explicit[1];
  return code === undefined || !isSzseEtfCode(code) ? undefined : code;
}
