// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 上游 JSON 的窄工具：只收窄类型、不做业务判断。
 *
 * 单独一层是因为四个 dataset 都要用，而且它们的失败语义必须一致：字段缺了就是
 * 缺了（不拿 0 顶替），数字字符串要能读（上游偶尔把数值给成字符串）。
 *
 * @module dsh-invest-provider-lixinger/host/parse
 */

/** 对象（不是数组）。 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 非空字符串。 */
export function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** 有限数字；数字字符串也认（上游个别接口会这样给）。 */
export function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/**
 * 上游的比率（0–1）→ 百分数。
 * @param value - 上游值，比如分位点 `0.805`、股息率 `0.0297`。
 * @returns 百分数（`80.5` / `2.97`）。
 */
export function percentOf(value: unknown): number | undefined {
  const ratio = numberOf(value);
  return ratio === undefined ? undefined : Math.round(ratio * 10000) / 100;
}

/**
 * 上游的 ISO 日期（`2026-11-20T00:00:00+08:00`）→ `YYYY-MM-DD`。
 * @param value - 上游 `date` 字段。
 * @returns 日期部分；不认识时 undefined。
 */
export function dateOf(value: unknown): string | undefined {
  const text = textOf(value);
  if (text === undefined) return undefined;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(text);
  return match?.[1];
}

/**
 * 异常 → 一句可读文本（不 value-import 核心的 describeError）。
 * @param error - 任意异常。
 * @returns 消息。
 */
export function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
