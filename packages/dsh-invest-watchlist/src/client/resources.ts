// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 自选页要读的两份目录:源清单与字段目录。
 *
 * 源清单由核心的 `dsh-invest/client` 持有(进程内 + `localStorage`,全站共用);
 * 这里只把失败/缓存状态折成自选认识的形状。字段目录留在自选自己的内存缓存里。
 *
 * @module dsh-invest-watchlist/client/resources
 */

import type { WatchlistFieldDecl } from 'dsh-invest/client/service';
import { loadSources, peekSources } from 'dsh-invest/client';
import type { WatchlistSourceInfo } from './api.ts';
import { watchlistCache, type WatchlistCache } from './cache.ts';

/** 一次源清单读取。 */
export interface SourcesResult {
  readonly sources: readonly WatchlistSourceInfo[];
  /** 这次请求失败,列表来自缓存。 */
  readonly fromCache: boolean;
}

/** 读取面。 */
export interface WatchlistResources {
  peekSources(): readonly WatchlistSourceInfo[] | undefined;
  peekFields(): readonly WatchlistFieldDecl[] | undefined;
  /** 失败且无缓存时 resolve undefined,不抛。 */
  sources(): Promise<SourcesResult | undefined>;
  fields(): Promise<readonly WatchlistFieldDecl[] | undefined>;
}

/**
 * 造一份读取面。多个表面各自一份,共享核心的源清单与 `cache`。
 * @param cache - 在途去重与字段目录缓存。
 * @returns 读取面。
 */
export function createWatchlistResources(cache: WatchlistCache = watchlistCache): WatchlistResources {
  return {
    peekSources: () => peekSources(),
    peekFields: () => cache.fields(),
    async sources() {
      const loaded = await loadSources();
      return loaded === undefined ? undefined : loaded;
    },
    async fields() {
      try {
        const list = await cache.once('fields', () => fetchFields());
        cache.rememberFields(list);
        return list;
      } catch {
        return cache.fields();
      }
    },
  };
}

/** 字段目录的原生请求;与自选 api 的 wire 形状一致。 */
async function fetchFields(): Promise<readonly WatchlistFieldDecl[]> {
  const response = await fetch('/dsh-invest/watchlist/fields', { headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`读取字段目录失败(HTTP ${response.status})`);
  const payload = (await response.json()) as { fields?: unknown };
  return Array.isArray(payload?.fields) ? payload.fields as readonly WatchlistFieldDecl[] : [];
}
