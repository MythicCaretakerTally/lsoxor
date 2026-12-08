// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 首页榜的载荷映射：东财的 dataset 形状与首页场景的形状不同时，在这个边界折一次。
 *
 * @module dsh-invest-provider-eastmoney/host/rankings
 */

/** 首页人气榜的载荷（场景声明只要求 `items` 是数组）。 */
export interface PopularityItemsPayload {
  readonly items: readonly Readonly<Record<string, unknown>>[];
}

/**
 * `eastmoney:hot-rank` → 首页人气榜的 `items`。
 * @param data - dataset 载荷。
 * @returns 去掉没有 `ticker` 的行后的 `{ items }`。
 */
export function popularityItemsOf(data: unknown): PopularityItemsPayload {
  const rows = (data as { rows?: unknown } | null | undefined)?.rows;
  if (!Array.isArray(rows)) return { items: [] };
  const items: Array<Readonly<Record<string, unknown>>> = [];
  for (const row of rows) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) continue;
    const ticker = (row as Record<string, unknown>)['ticker'];
    if (typeof ticker !== 'string' || ticker.trim() === '') continue;
    items.push(row as Record<string, unknown>);
  }
  return { items };
}
