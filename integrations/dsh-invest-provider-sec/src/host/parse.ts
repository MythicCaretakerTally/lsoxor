// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 上游 JSON 的守卫小工具。
 *
 * 只做「形状 → 纯数据」，不认识任何业务字段；异常分类留给调用方。
 *
 * @module dsh-invest-provider-sec/host/parse
 */

/** 对象但不是数组。 */
export function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 数组。 */
export function arrayOf(value: unknown): readonly unknown[] | undefined {
  return Array.isArray(value) ? value : undefined;
}

/** 非空字符串（trim 后为空按缺字段）。 */
export function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** 有限数；数字字符串也认（上游有的端点把数字给成字符串）。 */
export function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/**
 * `YYYY-MM-DD…` → `YYYY-MM-DD`。
 * @param value - 上游字段。
 * @returns 合法日期串；否则 undefined。
 */
export function dayOf(value: unknown): string | undefined {
  const text = textOf(value);
  if (text === undefined) return undefined;
  const day = text.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : undefined;
}

/**
 * 把字符串数组里合法的项取出来（去空、非字符串丢弃）。
 * @param value - 上游字段。
 * @returns 非空字符串数组。
 */
export function textsOf(value: unknown): readonly string[] {
  const list = arrayOf(value);
  if (list === undefined) return [];
  const out: string[] = [];
  for (const item of list) {
    const text = textOf(item);
    if (text !== undefined) out.push(text);
  }
  return out;
}
