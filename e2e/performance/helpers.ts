// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 性能故事共用的页面动作：行情 mux 替身与自选种子。
 *
 * @module e2e/performance/helpers
 */

import type { Page } from '@playwright/test';

/** 自选行的最小形状；行情由替身推，不依赖目录。 */
export function watchlistRows(count: number, prefix = 'TST'): unknown[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `i-${prefix.toLowerCase()}-${index}`,
    venue: 'binance',
    ticker: `${prefix}${String(index).padStart(4, '0')}`,
    family: 'spot',
    groupId: 'g-perf',
    order: index,
    addedAt: 1,
  }));
}

/** 自选种子文档：一个分组 + count 行。 */
export function watchlistSeed(count: number, prefix = 'TST'): { groups: unknown[]; items: unknown[] } {
  return {
    groups: [{ id: 'g-perf', name: '性能', parentId: null, order: 0 }],
    items: watchlistRows(count, prefix),
  };
}

/** 一条报价。`symbol` 是 `venue:ticker`；条目的市场段为空，键也按它拼。 */
export function quoteOf(symbol: string, price: number): Record<string, unknown> {
  const separator = symbol.indexOf(':');
  const venue = separator === -1 ? 'binance' : symbol.slice(0, separator);
  const ticker = separator === -1 ? symbol : symbol.slice(separator + 1);
  return {
    key: `${venue.toLowerCase()}\u0000\u0000${ticker}`,
    venue,
    ticker,
    name: ticker,
    code: ticker,
    market: 'spot',
    price,
    prevClose: price,
    pct: 0,
    chg: 0,
    providerId: 'binance',
    asOf: Date.now(),
    fetchedAt: Date.now(),
    stale: false,
  };
}

/** 行情 mux 替身：只接 `quotes`，其余帧原样转发给宿主。 */
export interface QuotesMuxMock {
  /** 当前存活的 quotes 订阅数。 */
  active(): number;
  /** 累计 `sub` 条数。 */
  subscribed(): number;
  /** 累计 `unsub` 条数。 */
  unsubscribed(): number;
  /** 每次订阅的 key（用于看窗口是否只含可见行）。 */
  keys(): readonly Record<string, unknown>[];
  /** 每次订阅的行数上限。 */
  maxRows(): number;
  pushFull(quotes: unknown[], seq: number): void;
  pushDelta(upsert: unknown[], base: number, seq: number): void;
}

/**
 * 接管 `/dsh-invest/mux` 上的 quotes 订阅。
 *
 * 必须在首次导航前注册：mux 在 `apply` 期就连。其他 kind 的帧转发给宿主，
 * 所以图表的 bars、目录等仍然是真的。
 * @param page - 页面。
 * @returns 可推帧、可读订阅账本的句柄。
 */
export async function mockQuotesMux(page: Page): Promise<QuotesMuxMock> {
  const active = new Set<string>();
  const keys: Record<string, unknown>[] = [];
  let subscribed = 0;
  let unsubscribed = 0;
  let maxRows = 0;
  let push: (payload: unknown, meta: { seq: number; base?: number }) => void = () => {};

  await page.routeWebSocket(/\/dsh-invest\/mux(?:\?|$)/, (ws) => {
    const server = ws.connectToServer();
    const send = (payload: unknown, meta: { seq: number; base?: number }): void => {
      for (const id of active) {
        ws.send(JSON.stringify({
          ch: 'frame',
          id,
          seq: meta.seq,
          ...(meta.base === undefined ? {} : { base: meta.base }),
          payload,
          asOf: Date.now(),
        }));
      }
    };
    push = send;
    ws.onMessage((message) => {
      const text = typeof message === 'string' ? message : message.toString();
      let decoded: { ch?: string; id?: unknown; kind?: string; key?: Record<string, unknown> } | undefined;
      try {
        decoded = JSON.parse(text) as typeof decoded;
      } catch {
        server.send(message);
        return;
      }
      const id = typeof decoded?.id === 'string' ? decoded.id : undefined;
      if (decoded?.ch === 'sub' && decoded.kind === 'quotes' && id !== undefined) {
        if (!active.has(id)) {
          active.add(id);
          subscribed += 1;
          const key = decoded.key ?? {};
          keys.push(key);
          const rows = Array.isArray(key['rows'])
            ? key['rows']
            : Array.isArray(key['ids']) ? key['ids'] : [];
          maxRows = Math.max(maxRows, rows.length);
          ws.send(JSON.stringify({ ch: 'ack', id, mode: 'stream' }));
        }
        return;
      }
      if (decoded?.ch === 'unsub' && id !== undefined && active.delete(id)) {
        unsubscribed += 1;
        return;
      }
      if (decoded?.ch === 'refresh' && id !== undefined && active.has(id)) return;
      server.send(message);
    });
    server.onMessage((message) => { ws.send(message); });
  });

  return {
    active: () => active.size,
    subscribed: () => subscribed,
    unsubscribed: () => unsubscribed,
    keys: () => keys,
    maxRows: () => maxRows,
    // quotes 的 `seq/base` 在 payload 里（见 host/mux/kinds/quotes.ts 的投影器），
    // 不是只放在 frame 信封上。
    pushFull: (quotes, seq) => push({ quotes, seq }, { seq }),
    pushDelta: (upsert, base, seq) => push({ delta: { upsert }, base, seq }, { base, seq }),
  };
}
