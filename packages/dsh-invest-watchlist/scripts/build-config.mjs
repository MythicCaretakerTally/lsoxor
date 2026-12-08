/**
 * dsh-invest-watchlist 的两份 esbuild 配置(与执行分离,测试可读)。
 *
 * externals 与 factory 外壳来自核心构建配置,不复制:宿主平台的种子模块表只有一份。
 * 本包只 value-import 核心的通用 symbol search 面板(`dsh-invest/client`);其它核心入口仍只允许 import type。Glide
 * 与它的 CSS 必须打进来 —— 运行时零 CDN,宿主模块表也解析不到它们。
 *
 * @module dsh-invest-watchlist/scripts/build-config
 */
import { readFile } from 'node:fs/promises';
import {
  CLIENT_EXTERNAL,
  CLIENT_FOOTER,
  clientBanner,
  clientChunkBanner,
} from '../../dsh-invest/scripts/esbuild-config.mjs';

/** 本包清单(banner id 与 files 自检都要用)。 */
export const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

export { CLIENT_EXTERNAL, CLIENT_FOOTER };

/**
 * Glide Data Grid 的样式表:构建时作为字符串注入(运行时零 CDN、不依赖 CSS loader)。
 *
 * 它的 dist/index.css 只有一组 @import,直接读进来在 <style> 里不会解析相对路径,
 * 所以这里递归把那几层内联成一份。
 */
async function inlineCss(fileUrl) {
  const text = await readFile(fileUrl, 'utf8');
  const base = new URL('.', fileUrl);
  const re = /@import\s+["']([^"']+)["'];?/g;
  let out = '';
  let last = 0;
  for (const match of text.matchAll(re)) {
    out += text.slice(last, match.index);
    const nested = new URL(match[1], base);
    if (!nested.pathname.includes('/dist/')) out += text.slice(match.index, match.index + match[0].length);
    else out += await inlineCss(nested).catch(() => '');
    last = match.index + match[0].length;
  }
  out += text.slice(last);
  return out;
}
const GRID_CSS = await inlineCss(new URL('../node_modules/@glideapps/glide-data-grid/dist/index.css', import.meta.url));

/** 自选主表的按需 chunk 文件名。 */
export const CLIENT_CHUNK_FILE = 'client.watchlist.js';

/** 浏览器半的 banner:包名必须是本包,否则 Desktop 拒绝加载。 */
export const CLIENT_BANNER = clientBanner(pkg.name);

/** 按需 chunk 的 banner:同一个包名,多一个 `chunk` 字段。 */
export const CLIENT_CHUNK_BANNER = clientChunkBanner(pkg.name, CLIENT_CHUNK_FILE);

/** host 半:node 20 ESM;核心只有类型 import,schemastery 由宿主解析。 */
export const HOST_BUILD = {
  entryPoints: ['src/index.ts'],
  outfile: 'lib/index.js',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  sourcemap: true,
  external: ['dsh-invest', '@deepseek-ai/*'],
  charset: 'utf8',
};

/**
 * 浏览器半:CJS factory。
 *
 * `.css` 走 text loader:Glide 的样式表以字符串进产物,挂载时注入一个
 * `<style>`(它自己不是 CSS-in-JS,运行时也不会去网络取)。
 */
export const CLIENT_BUILD = {
  entryPoints: ['src/client/index.tsx'],
  outfile: 'lib/client.js',
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: ['es2022'],
  jsx: 'automatic',
  external: [...CLIENT_EXTERNAL, 'dsh-invest/client'],
  mainFields: ['browser', 'module', 'main'],
  // CSS 走 define(而不是 import):不需要 loader,测试环境也不会因为缺 .css 解析失败。
  define: { __GRID_CSS__: JSON.stringify(GRID_CSS) },
  charset: 'utf8',
  sourcemap: true,
  minifyWhitespace: true,
  banner: { js: CLIENT_BANNER },
  footer: { js: CLIENT_FOOTER },
};

/** 自选主表：Glide 表格、分组、详情与弹层都在这里，首次打开自选时取回。 */
export const CLIENT_CHUNK_BUILD = {
  entryPoints: ['src/client/chunks/watchlist-surface.ts'],
  outfile: `lib/${CLIENT_CHUNK_FILE}`,
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: ['es2022'],
  jsx: 'automatic',
  external: [...CLIENT_EXTERNAL, 'dsh-invest/client'],
  mainFields: ['browser', 'module', 'main'],
  charset: 'utf8',
  sourcemap: true,
  minifyWhitespace: true,
  banner: { js: CLIENT_CHUNK_BANNER },
  footer: { js: CLIENT_FOOTER },
};
