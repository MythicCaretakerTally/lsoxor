/** 场景校验结果。 */
export type Verdict = true | string;

/** 普通对象。 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 有限数。 */
export function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** 非空字符串。 */
export function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}
