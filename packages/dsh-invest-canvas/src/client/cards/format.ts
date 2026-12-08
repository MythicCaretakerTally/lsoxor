// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 卡片正文里的数字格式与通用取值。
 *
 * 不引日期/数字库:卡片要的是「价格像价格、涨跌带正负号」,`Intl` 已经够了。
 *
 * @module dsh-invest-canvas/client/cards/format
 */

/** 一个普通对象。 */
export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 数字;不是有限数字时 undefined。 */
export function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** 价格/数量:最多 2 位小数,大数用千分位。 */
export function formatNumber(value: unknown, locale?: string): string {
  const number = numberOf(value);
  if (number === undefined) return '—';
  try {
    return new Intl.NumberFormat(locale, { maximumFractionDigits: Math.abs(number) < 1 ? 4 : 2 }).format(number);
  } catch {
    return String(number);
  }
}

/** 涨跌幅:带符号的百分数,保留 2 位。 */
export function formatPct(value: unknown): string {
  const number = numberOf(value);
  if (number === undefined) return '—';
  const sign = number > 0 ? '+' : '';
  return `${sign}${number.toFixed(2)}%`;
}

/** 涨跌方向;0 视为持平。 */
export function trendOf(value: unknown): 'up' | 'down' | 'flat' {
  const number = numberOf(value);
  if (number === undefined || number === 0) return 'flat';
  return number > 0 ? 'up' : 'down';
}

/** 一行里的主标题:挑最常见的几个字段名。 */
export function labelOfRow(row: Record<string, unknown>): string {
  for (const key of ['name', 'title', 'label', 'code', 'symbol', 'id', 'text']) {
    const value = row[key];
    if (typeof value === 'string' && value !== '') return value;
    if (typeof value === 'number') return String(value);
  }
  return '—';
}

/** 一行里的数值:优先价格字段。 */
export function valueOfRow(row: Record<string, unknown>): number | undefined {
  for (const key of ['price', 'last', 'value', 'close', 'amount', 'turnover', 'net', 'total']) {
    const value = numberOf(row[key]);
    if (value !== undefined) return value;
  }
  return undefined;
}

/** 一行里的涨跌幅。 */
export function pctOfRow(row: Record<string, unknown>): number | undefined {
  for (const key of ['pct', 'changePct', 'change', 'chg', 'pctChange', 'rate']) {
    const value = numberOf(row[key]);
    if (value !== undefined) return value;
  }
  return undefined;
}

/** 把 dataset 载荷归一成一串行(数组 / `{rows}` / 单对象)。 */
export function rowsOf(value: unknown): readonly Record<string, unknown>[] {
  if (Array.isArray(value)) {
    return value.map(asRecord).filter((row): row is Record<string, unknown> => row !== undefined);
  }
  const record = asRecord(value);
  if (record === undefined) return [];
  const rows = record['rows'];
  if (Array.isArray(rows)) {
    return rows.map(asRecord).filter((row): row is Record<string, unknown> => row !== undefined);
  }
  return [record];
}

/** 一张卡的正文通用错误块。 */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
