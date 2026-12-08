// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 粗市场声明与精确市场键的匹配。
 *
 * 发现阶段读不到市场表，只能声明 `future-usdt` / `option-usdt` / `linear-unknown`
 * 这类粗键；驱动可以把带 margin / settle / expiry 的精确键写进名录（ccxt 当前仍写
 * 粗键，精确键留给核心迁移后的驱动）。核心按粗键读名录时必须认这条映射，否则
 * 「有市场却一条名录都没有」。
 *
 * 规则：精确相等；`spot` 只认自己；族声明服务整族；`<family>-<settle>` 只服务同结算币；
 * `<family>-unknown` 服务水平未知的结算币。带明确结算币的声明不替别的结算币兜底。
 *
 * 这段语法与 `integrations/dsh-invest-provider-ccxt/src/host/lake.ts` 的
 * `isServedMarketType` 必须一致；改一边就改另一边。
 *
 * @module dsh-invest/host/lake/market-type
 */

/**
 * 粗声明 `declared` 是否服务精确实际键 `actual`。
 * @param declared - 发现阶段声明的粗市场键。
 * @param actual - 驱动从真实市场表算出的精确键。
 * @returns 匹配时为 true。
 */
export function marketTypeMatches(declared: string, actual: string): boolean {
  if (declared === actual) return true;
  // spot 没有结算/保证金轴，除精确匹配外没有第二种写法。
  if (actual === 'spot') return false;
  const parts = actual.split('-');
  const family = parts[0];
  if (family === undefined || family === '') return false;
  if (declared === family) return true;
  // 永续的结算币在第二段，交割/期权在第三段（前面还有 margin）。
  const settle = family === 'linear' || family === 'inverse' ? parts[1] : parts[2];
  if (settle === undefined) return false;
  return declared === `${family}-${settle}` || declared === `${family}-unknown`;
}
