// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 目录刷新失败后的下一次时点。
 *
 * 只处理**可重试**的失败：上游错误从 1 分钟指数翻倍到 6 小时，限速 15 分钟起。
 * 缺 token / token 无效 / 无权限这类配置错误不在这里排队，由协调器直接暂停自动刷新
 * （见 `isCatalogBlockingError`）。都带 ±20% 抖动，避免同批 slot 同时重试。
 *
 * @module dsh-invest/host/catalog/backoff
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const BASE = MINUTE;
const MAX = 6 * HOUR;
const RATE_LIMIT_MS = 15 * MINUTE;

/**
 * 失败后的等待毫秒数。
 * @param input - 连续失败次数（从 1 开始）与最近一次错误码。
 * @param input.failures - 连续失败次数。
 * @param input.code - 上游/分类错误码。
 * @param input.random - 抖动源，测试注入。
 * @returns 等待毫秒数。
 */
export function retryDelayMs(input: {
  readonly failures: number;
  readonly code?: string;
  readonly random?: () => number;
}): number {
  const failures = Math.max(1, Math.floor(input.failures));
  const random = input.random ?? Math.random;
  const jitter = 0.8 + random() * 0.4;
  const base = input.code === 'rate-limited'
    ? RATE_LIMIT_MS
    : Math.min(MAX, BASE * 2 ** (failures - 1));
  return Math.max(MINUTE, Math.round(base * jitter));
}
