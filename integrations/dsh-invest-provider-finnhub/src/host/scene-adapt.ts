// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Finnhub dataset → 详情页场景的载荷映射。
 *
 * `/etf/holdings` 给的是 `{ symbol, holdings: [...] }`，每行字段名是上游自己的；
 * 场景只要求 `code/name` 与可选权重。
 *
 * @module dsh-invest-provider-finnhub/host/scene-adapt
 */

/** 一行持仓。 */
export interface EtfHoldingSceneRow {
  readonly code: string;
  readonly name: string;
  readonly weightPercent?: number;
}

/** 取非空字符串。 */
function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text === '' ? undefined : text;
}

/** 取有限数。 */
function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const parsed = Number(value.replace(/[%,]/g, '').trim());
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * `finnhub:etf-holdings` → `instrument:etf-holdings`。
 * @param data - dataset 载荷。
 * @returns 场景载荷；坏行丢弃。
 */
export function finnhubEtfHoldingsOf(data: unknown): { rows: EtfHoldingSceneRow[] } {
  const payload = (data ?? {}) as { readonly holdings?: unknown };
  const raw = payload.holdings;
  const rows: EtfHoldingSceneRow[] = [];
  if (!Array.isArray(raw)) return { rows };
  for (const row of raw) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) continue;
    const one = row as Record<string, unknown>;
    const code = textOf(one['symbol']) ?? textOf(one['code']);
    const name = textOf(one['name']);
    if (code === undefined || name === undefined) continue;
    const weight = numberOf(one['percent']) ?? numberOf(one['weightPercent']) ?? numberOf(one['weight']);
    rows.push({ code, name, ...(weight === undefined ? {} : { weightPercent: weight }) });
  }
  return { rows };
}
