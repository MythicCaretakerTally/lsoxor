// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 上游 JSON 的字段收窄。
 *
 * 东财的字段是压缩名且类型不稳（同一个数字有时是 `12.3` 有时是 `'12.3'`），所以
 * 读值一律走这里：**缺一格就返回 undefined**，由调用方决定是丢这一行还是判结构变了 ——
 * 用 0 顶替会把「没有这一格」画成「价格是 0」。
 *
 * @module dsh-invest-provider-eastmoney/host/parse
 */

/** 普通对象（数组不算）。 */
export function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 非空数字；`null` / `'-'` / 空串 → undefined。 */
export function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '' && value.trim() !== '-') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** 非空字符串。 */
export function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}
