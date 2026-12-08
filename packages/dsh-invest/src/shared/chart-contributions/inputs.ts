// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 原生指标 inputs 的 **DSL 镜像**（Vela 的 `InputSchema`）。
 *
 * 只镜像字段集，不引用 Vela 的类型；校验失败整组拒绝。
 *
 * @module dsh-invest/shared/chart-contributions/inputs
 */

/** 输入类型，与 Vela 的 `InputType` 一一对应。 */
export type ChartInputType =
  | 'int' | 'float' | 'bool' | 'string' | 'source' | 'color' | 'price'
  | 'time' | 'session' | 'timeframe' | 'symbol' | 'text_area';

/** 一个输入项。 */
export interface ChartInputSchema {
  readonly key: string;
  readonly title: string;
  readonly type: ChartInputType;
  readonly defval: unknown;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly options?: readonly string[];
  readonly group?: string;
  readonly inline?: string;
  readonly tab?: string;
  readonly when?: unknown;
  readonly tooltip?: string;
}

const TYPES: readonly ChartInputType[] = [
  'int', 'float', 'bool', 'string', 'source', 'color', 'price',
  'time', 'session', 'timeframe', 'symbol', 'text_area',
];

/** 默认值类型与声明一致吗。 */
function defvalMatches(type: ChartInputType, value: unknown): boolean {
  if (type === 'bool') return typeof value === 'boolean';
  if (type === 'int' || type === 'float' || type === 'price') {
    return typeof value === 'number' && Number.isFinite(value);
  }
  return typeof value === 'string';
}

/**
 * 校验一组 inputs。
 * @param value - 插件交的任何东西。
 * @returns 合法时原样返回；否则 `undefined`。
 */
export function validateInputs(value: unknown): ChartInputSchema[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  const out: ChartInputSchema[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return undefined;
    const record = item as Record<string, unknown>;
    const key = record['key'];
    const title = record['title'];
    const type = record['type'];
    if (typeof key !== 'string' || key.trim() === '' || seen.has(key)) return undefined;
    if (typeof title !== 'string' || title.trim() === '') return undefined;
    if (typeof type !== 'string' || !TYPES.includes(type as ChartInputType)) return undefined;
    if (!defvalMatches(type as ChartInputType, record['defval'])) return undefined;
    if (record['options'] !== undefined) {
      const options = record['options'];
      if (!Array.isArray(options) || options.some((option) => typeof option !== 'string')) return undefined;
    }
    seen.add(key);
    out.push(record as unknown as ChartInputSchema);
  }
  return out;
}
