// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 详情面板的数字/时间格式化（纯函数）。
 *
 * 单位用中文的万/亿；时间由调用方给 IANA 时区，默认上海（A 股）。
 * 非法值一律 `—`，不把 undefined 画成 0。
 *
 * @module dsh-invest/client/detail-format
 */

const DASH = '—';

/** 是否是有限数。 */
function finite(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** 价格：两位小数。 */
export function formatPrice(value: number | undefined): string {
  return finite(value) ? value.toFixed(2) : DASH;
}

/** 金额：万/亿，保留两位。 */
export function formatAmount(value: number | undefined): string {
  if (!finite(value)) return DASH;
  const abs = Math.abs(value);
  if (abs >= 1e8) return `${(value / 1e8).toFixed(2)}亿`;
  if (abs >= 1e4) return `${(value / 1e4).toFixed(2)}万`;
  return value.toFixed(2);
}

/** 量：万/亿，保留两位。 */
export function formatVolume(value: number | undefined): string {
  return formatAmount(value);
}

/**
 * 加密价格：按量级给小数位。
 *
 * 股票的 2 位小数对 BTC/小币不适用（`0.00001234` 会变成 `0.00`）；这里只按数值
 * 大小分档，不猜交易所的 tick size。
 * @param value - 价格。
 * @returns 展示串。
 */
export function formatMarketPrice(value: number | undefined): string {
  if (!finite(value)) return DASH;
  const abs = Math.abs(value);
  if (abs >= 1000) return value.toFixed(2);
  if (abs >= 1) return value.toFixed(3);
  if (abs >= 0.01) return value.toFixed(4);
  if (abs >= 0.0001) return value.toFixed(6);
  return value.toFixed(8);
}

/**
 * K/M/B 紧凑数：加密的数量与合计。
 *
 * 万/亿是 A 股的读法；加密盘口更常见 68.17K。小于 1 的数量保留有效位。
 * @param value - 数量/金额。
 * @returns 展示串。
 */
export function formatCompact(value: number | undefined): string {
  if (!finite(value)) return DASH;
  const abs = Math.abs(value);
  if (abs >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(value / 1e3).toFixed(2)}K`;
  if (abs >= 1) return value.toFixed(2);
  if (abs >= 0.01) return value.toFixed(4);
  return value === 0 ? '0.00' : value.toPrecision(2);
}

/** 百分比：正数带 +，零不带。 */
export function formatPercent(value: number | undefined): string {
  if (!finite(value)) return DASH;
  if (value === 0) return '0.00%';
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;
}

/**
 * 数量：股票/份额走万/亿，加密的小额保留有效位。
 *
 * `formatVolume` 对 `0.0012` 会显示 `0.00`；逐笔的量经常小于 1，不能共用。
 * @param value - 数量。
 * @returns 展示串。
 */
export function formatQuantity(value: number | undefined): string {
  if (!finite(value)) return DASH;
  const abs = Math.abs(value);
  if (abs >= 1e8) return `${(value / 1e8).toFixed(2)}亿`;
  if (abs >= 1e4) return `${(value / 1e4).toFixed(2)}万`;
  if (abs >= 1) return value.toFixed(2);
  if (abs >= 0.01) return value.toFixed(4);
  return value === 0 ? '0.00' : value.toPrecision(2);
}

/** 时分秒：逐笔的时间列；时区与详情页一致。 */
export function formatClock(value: number | undefined, timezone = 'Asia/Shanghai'): string {
  if (!finite(value)) return DASH;
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(value));
  } catch {
    return new Intl.DateTimeFormat('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(value));
  }
}

/** 日期时间：按给定时区，默认上海。 */
export function formatDateTime(value: number | undefined, timezone = 'Asia/Shanghai'): string {
  if (!finite(value)) return DASH;
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(value));
  } catch {
    return new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(value));
  }
}

/** 相对时间：刚刚/分钟/小时/昨天/日期。 */
export function formatRelativeTime(value: number | undefined, now = Date.now()): string {
  if (!finite(value)) return DASH;
  const diff = now - value;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}小时前`;
  if (diff < 172_800_000) return '昨天';
  return formatDateTime(value).slice(0, 10);
}
