/**
 * 把 TuShare 的龙虎榜原始行映射成行情页「龙虎榜」场景的载荷。
 *
 * TuShare 的列名与东财不同（`ts_code` / `net_amount` / `pct_change`），而且顶层没有
 * 交易日；这里只做形状映射，缺的字段不编。
 *
 * @module dsh-invest-provider-tushare/host/lhb-scene
 */

/** 场景载荷的一行。 */
export interface LhbSceneRow {
  readonly ticker: string;
  readonly name: string;
  readonly reason?: string;
  readonly netBuy?: number;
  readonly changePct?: number;
}

/** `600519.SH` → `600519`；认不出时 undefined。 */
function tickerOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const code = value.split('.')[0]?.trim() ?? '';
  return /^\d{6}$/u.test(code) ? code : undefined;
}

/**
 * `tushare:top-list` 的载荷 → `market:a-share-lhb`。
 * @param data - dataset 载荷（`{ rows: [{ ts_code, name, net_amount, pct_change, reason }] }`）。
 * @returns 场景载荷。
 */
export function toLhbScene(data: unknown): { rows: LhbSceneRow[] } {
  const rows = (data as { rows?: unknown } | null | undefined)?.rows;
  if (!Array.isArray(rows)) return { rows: [] };
  const out: LhbSceneRow[] = [];
  for (const row of rows) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) continue;
    const record = row as Record<string, unknown>;
    const ticker = tickerOf(record['ts_code']);
    const name = typeof record['name'] === 'string' ? record['name'].trim() : '';
    const netBuy = typeof record['net_amount'] === 'number' ? record['net_amount'] : Number(record['net_amount']);
    if (ticker === undefined || name === '' || !Number.isFinite(netBuy)) continue;
    const changePct = typeof record['pct_change'] === 'number' ? record['pct_change'] : Number(record['pct_change']);
    const reason = typeof record['reason'] === 'string' && record['reason'] !== '' ? record['reason'] : undefined;
    out.push({
      ticker,
      name,
      netBuy,
      ...(Number.isFinite(changePct) ? { changePct } : {}),
      ...(reason === undefined ? {} : { reason }),
    });
  }
  return { rows: out };
}
