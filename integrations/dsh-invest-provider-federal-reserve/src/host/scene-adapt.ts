/**
 * `fed:h15` → 跨资产条的「美债 10Y」一格。
 *
 * H.15 载荷是一条日频序列；跨资产条只要最后两个观测：最新收益率与相对前一日的
 * 变化（百分点）。期限由场景订阅的默认参数决定（`h15` 缺省就是 10y）。
 *
 * @module dsh-invest-provider-federal-reserve/host/scene-adapt
 */

/** 收掉浮点尾巴。 */
function round(value: number): number {
  const rounded = Math.round(value * 1e4) / 1e4;
  return rounded === 0 ? 0 : rounded;
}

/**
 * 把 H.15 序列折成跨资产条的一格。
 * @param data - `fed:h15` 的载荷。
 * @returns 场景载荷。
 * @throws Error 载荷不是预期形状或不足两个观测（由场景折成 upstream-error）。
 */
export function toCrossAssetUs10y(data: unknown): {
  id: 'us10y';
  price: number;
  previousClose: number;
  change: number;
  changePct: number;
  marketTime?: string;
} {
  const payload = typeof data === 'object' && data !== null && !Array.isArray(data)
    ? data as { readonly readings?: unknown }
    : {};
  const readings = Array.isArray(payload.readings) ? payload.readings : [];
  const first = readings[0];
  const points = typeof first === 'object' && first !== null
    ? (first as { readonly points?: unknown }).points
    : undefined;
  if (!Array.isArray(points) || points.length < 2) {
    throw new Error('fed:h15 载荷不足两个观测，无法计算 10Y 的日变化。');
  }
  const latest = points[points.length - 1] as { readonly date?: unknown; readonly value?: unknown };
  const previous = points[points.length - 2] as { readonly date?: unknown; readonly value?: unknown };
  if (typeof latest.value !== 'number' || !Number.isFinite(latest.value)
    || typeof previous.value !== 'number' || !Number.isFinite(previous.value)
    || previous.value <= 0) {
    throw new Error('fed:h15 的最新或前一观测不是有效数值。');
  }
  const change = round(latest.value - previous.value);
  return {
    id: 'us10y',
    price: round(latest.value),
    previousClose: round(previous.value),
    change,
    changePct: round(change / previous.value * 100),
    ...(typeof latest.date === 'string' && latest.date.trim() !== ''
      ? { marketTime: latest.date }
      : {}),
  };
}
