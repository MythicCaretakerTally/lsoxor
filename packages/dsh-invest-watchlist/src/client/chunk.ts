// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 包内按需 chunk 的加载面。
 *
 * 宿主给每个 plugin factory 注入的 `require` 带 `async()`；`./client.<name>.js`
 * 会按 `/plugins/<包名>/client.<name>.js?rev=<本包 rev>` 取回并等 chunk 注册。
 *
 * @module dsh-invest-watchlist/client/chunk
 */

/** 宿主注入的 require 的 chunk 面。 */
interface ChunkRequire {
  async<T>(specifier: string): Promise<T>;
}

declare const __WATCHLIST_CHUNK_REV__: string | undefined;

/**
 * 子 chunk 的内容摘要。
 *
 * 写进父产物，chunk 改动时父产物的 `rev` 也会变，避免浏览器拿同一 `?rev=` 的旧缓存。
 */
export const CHUNK_REV: string = typeof __WATCHLIST_CHUNK_REV__ === 'string' ? __WATCHLIST_CHUNK_REV__ : 'dev';

/**
 * 加载本包的按需 chunk。
 * @param fileName - `client.<name>.js`。
 * @returns chunk 的 exports。
 */
export function loadClientChunk<T>(fileName: string): Promise<T> {
  return (require as unknown as ChunkRequire).async<T>(`./${fileName}`);
}
