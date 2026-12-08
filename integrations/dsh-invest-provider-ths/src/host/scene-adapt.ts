// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 把同花顺涨停揭秘映射成行情页「涨停池」场景的载荷。
 *
 * 同花顺的连板是 `2天2板` 这样的**原文**（场景契约允许字符串），封板时间叫
 * `firstSealAt`（场景叫 `time`），另有封单额与板型是东财没有的。
 *
 * @module dsh-invest-provider-ths/host/scene-adapt
 */

/** 一行上游。 */
type Row = Readonly<Record<string, unknown>>;

/** 取数值；认不出当缺失。 */
function num(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** 取字符串；空串当缺失。 */
function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/**
 * `ths:limit-up` → `market:a-share-limit-up`。
 * @param data - dataset 载荷（`{date, rows:[{ticker,name,...}]}`）。
 * @returns 场景载荷。
 */
export function toLimitUpScene(data: unknown): {
  date?: string;
  rows: Array<Record<string, unknown>>;
} {
  const payload = (data ?? {}) as { date?: unknown; rows?: unknown };
  const rows = Array.isArray(payload.rows) ? (payload.rows as Row[]) : [];
  const out: Array<Record<string, unknown>> = [];
  for (const row of rows) {
    const ticker = text(row['ticker']);
    const name = text(row['name']);
    // 只收 6 位 A 股代码：带前缀的写法界面打不开详情，留在表里就是一行死链。
    if (ticker === undefined || !/^\d{6}$/u.test(ticker) || name === undefined) continue;
    const price = num(row['price']);
    const changePct = num(row['changePct']);
    const streak = row['streak'];
    const time = text(row['firstSealAt']) ?? text(row['time']);
    const reason = text(row['reason']);
    const boardType = text(row['boardType']);
    const sealAmount = num(row['sealAmount']);
    out.push({
      ticker,
      name,
      ...(price === undefined ? {} : { price }),
      ...(changePct === undefined ? {} : { changePct }),
      ...(typeof streak === 'number' || typeof streak === 'string' ? { streak } : {}),
      ...(time === undefined ? {} : { time }),
      ...(reason === undefined ? {} : { reason }),
      ...(boardType === undefined ? {} : { boardType }),
      ...(sealAmount === undefined ? {} : { sealAmount }),
    });
  }
  const date = text(payload.date);
  return { ...(date === undefined ? {} : { date }), rows: out };
}
