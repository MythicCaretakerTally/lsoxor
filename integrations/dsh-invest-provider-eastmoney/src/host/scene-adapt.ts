// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 东财 dataset → 详情页场景的载荷映射。
 *
 * 场景契约归应用所有；东财的 `stock-ownership` 是一个五段 bundle，股东户数段
 * 有第二源，所以绑定只把这一段挑出来。
 *
 * @module dsh-invest-provider-eastmoney/host/scene-adapt
 */

/** 一行股东户数。 */
export interface HolderCountSceneRow {
  readonly date: string;
  readonly holderNum: number;
  readonly changeRatio?: number;
}

/**
 * `eastmoney:stock-ownership` → `instrument:shareholder-count`。
 * @param data - dataset 载荷。
 * @returns 场景载荷；缺段时给空表。
 */
export function toHolderCountScene(data: unknown): { ticker: string; rows: HolderCountSceneRow[] } {
  const payload = (data ?? {}) as {
    readonly ticker?: unknown;
    readonly sections?: { readonly holders?: { readonly rows?: unknown } };
  };
  const ticker = typeof payload.ticker === 'string' ? payload.ticker : '';
  const raw = payload.sections?.holders?.rows;
  const rows: HolderCountSceneRow[] = [];
  if (Array.isArray(raw)) {
    for (const row of raw) {
      if (typeof row !== 'object' || row === null || Array.isArray(row)) continue;
      const one = row as Record<string, unknown>;
      const date = typeof one['date'] === 'string' ? one['date'].trim() : '';
      const holderNum = one['holderNum'];
      if (date === '' || typeof holderNum !== 'number' || !Number.isFinite(holderNum)) continue;
      const changeRatio = one['changeRatio'];
      rows.push({
        date,
        holderNum,
        ...(typeof changeRatio === 'number' && Number.isFinite(changeRatio) ? { changeRatio } : {}),
      });
    }
  }
  return { ticker, rows };
}

/** 有限数。 */
function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * `eastmoney:limit-pools` → `market:a-share-limit-up-review`。
 *
 * 昨日涨停段在 provider 里已经按**全部行**算过平均/中位数/涨跌平，这里只做形状
 * 搬运；缺段或计数缺失时抛错（由场景折成 `upstream-error`），不用 0 冒充。
 * @param data - dataset 载荷。
 * @returns 场景载荷。
 */
export function toLimitUpReviewScene(data: unknown): {
  date: string;
  count: number;
  promoted: number;
  promotionPct?: number;
  avgChangePct?: number;
  medianChangePct?: number;
  up: number;
  down: number;
  flat: number;
} {
  const payload = typeof data === 'object' && data !== null && !Array.isArray(data)
    ? data as Record<string, unknown>
    : {};
  const date = typeof payload['date'] === 'string' ? payload['date'].trim() : '';
  const yesterday = typeof payload['yesterday'] === 'object' && payload['yesterday'] !== null
    ? payload['yesterday'] as Record<string, unknown>
    : {};
  const sentiment = typeof payload['sentiment'] === 'object' && payload['sentiment'] !== null
    ? payload['sentiment'] as Record<string, unknown>
    : {};
  const count = numberOf(yesterday['count']);
  const promoted = numberOf(yesterday['promoted']);
  const up = numberOf(yesterday['up']);
  const down = numberOf(yesterday['down']);
  const flat = numberOf(yesterday['flat']);
  if (date === '' || count === undefined || promoted === undefined
    || up === undefined || down === undefined || flat === undefined) {
    throw new Error('limit-pools 载荷缺少昨日涨停段，无法映射成昨日涨停表现场景。');
  }
  const avgChangePct = numberOf(yesterday['avgChangePct']);
  const medianChangePct = numberOf(yesterday['medianChangePct']);
  const promotionPct = numberOf(sentiment['promotionPct']);
  return {
    date,
    count,
    promoted,
    ...(promotionPct === undefined ? {} : { promotionPct }),
    ...(avgChangePct === undefined ? {} : { avgChangePct }),
    ...(medianChangePct === undefined ? {} : { medianChangePct }),
    up,
    down,
    flat,
  };
}
