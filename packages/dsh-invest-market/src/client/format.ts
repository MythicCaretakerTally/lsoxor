// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 数字与时间的显示格式。
 *
 * 只做展示，不改数据：缺失的数值不要在这里补 0 —— 调用方先决定「有没有这一格」。
 *
 * @module dsh-invest-market/client/format
 */

/** 涨跌方向。 */
export type Tone = 'up' | 'down' | 'flat';

/**
 * 方向：中国市场涨红跌绿；0 与缺失都算平。
 * @param value - 涨跌幅（百分数）。
 * @returns 方向。
 */
export function toneOf(value: number | null | undefined): Tone {
  if (value === undefined || value === null || !Number.isFinite(value) || value === 0) return 'flat';
  return value > 0 ? 'up' : 'down';
}

/**
 * 价格：两位小数，千分位。
 * @param value - 数值。
 * @param locale - `zh` / `en`。
 * @returns 文本。
 */
export function formatPrice(value: number, locale: string): string {
  return new Intl.NumberFormat(locale.startsWith('en') ? 'en-US' : 'zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

/**
 * ETF 价格：3 位小数。
 *
 * 场内基金按 0.001 报价，用股票的两小数会把 4.018 抹成 4.02 —— 在榜单里比较
 * 几只 1 元附近的 ETF 时，这点差异正是它们在净值附近的全部信息。
 * @param value - 数值。
 * @param locale - `zh` / `en`。
 * @returns 文本。
 */
export function formatEtfPrice(value: number, locale: string): string {
  return new Intl.NumberFormat(locale.startsWith('en') ? 'en-US' : 'zh-CN', {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  }).format(value);
}

/**
 * 计数（涨跌家数）：千分位、无小数。
 * @param value - 整数。
 * @param locale - `zh` / `en`。
 * @returns 文本。
 */
export function formatCount(value: number, locale: string): string {
  return new Intl.NumberFormat(locale.startsWith('en') ? 'en-US' : 'zh-CN', {
    maximumFractionDigits: 0,
  }).format(value);
}

/**
 * 涨跌幅：带符号的百分数。
 * @param value - 百分数（`1.2` = +1.2%）。
 * @returns 文本。
 */
export function formatPct(value: number): string {
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

/**
 * 涨跌点数：带符号、千分位。
 *
 * 指数与报价格同时给「涨跌额」与「涨跌幅」：只看百分比时，一个 0.8% 的
 * 三万点指数与 0.8% 的十元 ETF 看起来一样重，金额与点数是另一把尺子。
 * @param value - 涨跌额。
 * @param locale - `zh` / `en`。
 * @returns 文本。
 */
export function formatSigned(value: number, locale: string): string {
  const sign = value > 0 ? '+' : '';
  return `${sign}${new Intl.NumberFormat(locale.startsWith('en') ? 'en-US' : 'zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)}`;
}

/**
 * 成交额/资金额：中文用亿/万，英文用 B/M。
 * @param value - 元。
 * @param locale - `zh` / `en`。
 * @returns 文本。
 */
export function formatAmount(value: number, locale: string): string {
  const english = locale.startsWith('en');
  const abs = Math.abs(value);
  // 中文的「亿」是 1e8，英文的 B 是 1e9；两边不是同一个刻度，不能共用一档。
  if (abs >= 1e12) return `${(value / 1e12).toFixed(2)}${english ? 'T' : '万亿'}`;
  if (english) {
    if (abs >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
    if (abs >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
    if (abs >= 1e3) return `${(value / 1e3).toFixed(2)}K`;
  } else {
    if (abs >= 1e8) return `${(value / 1e8).toFixed(2)}亿`;
    if (abs >= 1e4) return `${(value / 1e4).toFixed(2)}万`;
  }
  return new Intl.NumberFormat(english ? 'en-US' : 'zh-CN', { maximumFractionDigits: 0 }).format(value);
}

/**
 * 行情里的 `YYYY-MM-DD HH:MM:SS` → `HH:MM`。
 * @param value - 上游时间原文。
 * @returns `HH:MM`；形状不符时原样返回。
 */
export function formatMarketTime(value: string): string {
  const match = /(?:^|\s)(\d{2}:\d{2})/.exec(value);
  return match?.[1] ?? value;
}

/**
 * 把 epoch ms 折成当天 `HH:MM:SS`（本地时区，按 `locale` 选格式）。
 * @param ms - 时刻。
 * @param locale - `zh` / `en`。
 * @returns 文本。
 */
export function formatClock(ms: number, locale: string): string {
  return new Intl.DateTimeFormat(locale.startsWith('en') ? 'en-US' : 'zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(ms);
}

/**
 * 把 `YYYY-MM-DD` 折成 `MM-DD`。
 * @param date - 日期。
 * @returns `MM-DD`。
 */
export function formatDay(date: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.slice(5) : date;
}
