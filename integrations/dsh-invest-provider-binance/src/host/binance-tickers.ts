/**
 * 24h ticker 快照：给 `rank` 选择器提供成交量排序。
 *
 * 一次 `ticker/24hr`（不带 symbol）就回全部标的，5 秒级缓存即可；绝不为目录里
 * 每只标的各发一次请求 —— 现货 5000+ 只那样打会把权重瞬间烧光。
 *
 * @module dsh-invest-provider-binance/host/binance-tickers
 */

import type { FetchJson } from 'dsh-invest';

/** 成交量查询；查询失败返回 undefined（排序时当「没有成交量」排在后面）。 */
export type VolumeOf = (symbol: string) => Promise<number | undefined>;

/** 快照缓存时长：ticker 是滚动 24h，分钟级足够。 */
const CACHE_MS = 60_000;

/**
 * 造一个按 symbol 取 24h 报价成交量的查询。
 * @param http - 出站面。
 * @param url - 不带 symbol 的 ticker/24hr 端点。
 * @param now - 时钟（测试注入）。
 * @returns `volumeOf`。
 */
export function createVolumeLookup(
  http: FetchJson,
  url: string,
  now: () => number = Date.now,
): VolumeOf {
  let snapshot: { at: number; volumes: Map<string, number> } | undefined;
  let pending: Promise<Map<string, number>> | undefined;

  const load = async (): Promise<Map<string, number>> => {
    const response = await http(url);
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`Binance ticker/24hr 返回 HTTP ${String(response.status)}`);
    }
    const rows = Array.isArray(response.body) ? response.body : [];
    const volumes = new Map<string, number>();
    for (const row of rows) {
      if (typeof row !== 'object' || row === null) continue;
      const record = row as Record<string, unknown>;
      const symbol = record['symbol'];
      const quote = Number(record['quoteVolume']);
      if (typeof symbol === 'string' && symbol !== '' && Number.isFinite(quote)) {
        volumes.set(symbol, quote);
      }
    }
    return volumes;
  };

  return async (symbol: string): Promise<number | undefined> => {
    const at = now();
    if (snapshot !== undefined && at - snapshot.at < CACHE_MS) return snapshot.volumes.get(symbol);
    pending ??= load().then((volumes) => {
      snapshot = { at, volumes };
      return volumes;
    }).finally(() => {
      pending = undefined;
    });
    try {
      const volumes = await pending;
      return volumes.get(symbol);
    } catch {
      return undefined;
    }
  };
}
