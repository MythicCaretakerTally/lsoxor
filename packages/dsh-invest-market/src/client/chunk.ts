// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 包内按需 chunk 的加载面。
 *
 * DSH 的 ModuleLoader 给每个 plugin factory 注入的 `require` 带一个 `async()`：
 * 传 `./client.<name>.js` 时它按 `/plugins/<包名>/client.<name>.js?rev=<本包 rev>`
 * 取文件，并等 chunk 里的 `__ModuleLoader__.load({ chunk })` 注册完成。文件名必须
 * 匹配 `client.<字母数字>.js`，宿主只认这个形状。
 *
 * @module dsh-invest-market/client/chunk
 */

/** 宿主注入的 require 的 chunk 面（其余 require 行为由 bundle 内部消费）。 */
interface ChunkRequire {
  async<T>(specifier: string): Promise<T>;
}

declare const __MARKET_CHUNK_REV__: string | undefined;

/**
 * 当前 chunk 的内容摘要。
 *
 * 它被写进父 bundle，父 bundle 的内容哈希决定 `/plugins/??...&rev=`；没有它，
 * 只改 chunk 时父 bundle 不变，浏览器会拿 `?rev=` 相同的旧缓存。
 */
export const CHUNK_REV: string = typeof __MARKET_CHUNK_REV__ === 'string' ? __MARKET_CHUNK_REV__ : 'dev';

/**
 * 加载本包的按需 chunk。
 * @param fileName - `client.<name>.js`，与构建产物同名。
 * @returns chunk 的 exports。
 */
export function loadClientChunk<T>(fileName: string): Promise<T> {
  return (require as unknown as ChunkRequire).async<T>(`./${fileName}`);
}
