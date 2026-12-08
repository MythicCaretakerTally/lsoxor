/**
 * `cboe:vix` → 跨资产条的 VIX 一格。
 *
 * Cboe 的载荷是「最新截面 + 相对 1/5/20 个交易日前收盘的变化」；跨资产条只要最新
 * 收盘与日变化，所以这里把 `change1d` 折回昨收与百分比。
 *
 * @module dsh-invest-provider-cboe/host/scene-adapt
 */

/** 收掉浮点尾巴。 */
function round(value: number): number {
  const rounded = Math.round(value * 1e4) / 1e4;
  return rounded === 0 ? 0 : rounded;
}

/**
 * 把 VIX 截面折成跨资产条的一格。
 * @param data - `cboe:vix` 的载荷。
 * @returns 场景载荷。
 * @throws Error 载荷里没有 VIX 或没有 1 日变化（由场景折成 upstream-error）。
 */
export function toCrossAssetVix(data: unknown): {
  id: 'vix';
  price: number;
  previousClose: number;
  change: number;
  changePct: number;
  marketTime?: string;
} {
  const payload = typeof data === 'object' && data !== null && !Array.isArray(data)
    ? data as { readonly asOfDate?: unknown; readonly indices?: unknown }
    : {};
  const indices = Array.isArray(payload.indices) ? payload.indices : [];
  const vix = indices.find((one): one is Record<string, unknown> =>
    typeof one === 'object' && one !== null && (one as Record<string, unknown>)['symbol'] === 'VIX');
  const close = vix === undefined ? undefined : vix['close'];
  const change = vix === undefined ? undefined : vix['change1d'];
  if (typeof close !== 'number' || !Number.isFinite(close)
    || typeof change !== 'number' || !Number.isFinite(change)) {
    throw new Error('cboe:vix 载荷里没有 VIX 的最新收盘或 1 日变化。');
  }
  const previousClose = round(close - change);
  if (previousClose <= 0) throw new Error('cboe:vix 的 VIX 昨收不为正，无法计算涨跌幅。');
  const marketTime = typeof payload.asOfDate === 'string' ? payload.asOfDate.trim() : '';
  return {
    id: 'vix',
    price: round(close),
    previousClose,
    change: round(change),
    changePct: round(change / previousClose * 100),
    ...(marketTime === '' ? {} : { marketTime }),
  };
}
