// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 美股代码归一化。
 *
 * FMP 的 symbol 就是它的目录/行情里的写法:`AAPL`、`BRK.B`、`BRK-B`(两种都有人
 * 写)、`000001.SZ`(国际代码)。所以这里**只做大小写与形状**两件事,不猜交易所
 * 后缀 —— FMP 自己认哪个,就由上游回答(`402` 折成 not-covered)。
 *
 * @module dsh-invest-provider-fmp/host/symbol
 */

/**
 * 合法的 FMP symbol 形状。
 *
 * 首字符不能是 `.`/`-`;允许字母、数字与 `.`/`-`(BRK.B / BRK-B / 000001.SZ)。
 * 上限 20 与 FMP 最长的几个国际代码留了余量。
 */
const SYMBOL = /^[A-Z0-9][A-Z0-9.-]{0,19}$/;

/**
 * 把用户写法折成 FMP symbol。
 *
 * 大小写不敏感(`aapl` → `AAPL`);含冒号/空格/斜杠的一律拒绝 —— 那些会把
 * `venue:ticker` 的身份再切一刀,到了上游也只会得到一条 402。
 * @param raw - 用户/文档里的 ticker。
 * @returns 大写的 FMP symbol;形状不认时 undefined。
 */
export function fmpSymbolOf(raw: string): string | undefined {
  const text = raw.trim().toUpperCase();
  return SYMBOL.test(text) ? text : undefined;
}
