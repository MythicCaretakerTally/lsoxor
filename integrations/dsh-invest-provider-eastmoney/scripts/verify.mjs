/**
 * 构建产物自检(host + client)。
 *
 * 拦的都是「esbuild 会通过、装进宿主才炸/静默失效」的错误:ModuleLoader banner 与
 * 包名不一致、双入口/清单漂移、核心或首页被运行期打进产物、稳定 slot/id 丢失、
 * 浏览器半反向依赖上游 HTTP 主机、运行时引用外部 CDN、sourcemap 混进 npm 包。
 *
 * `build.mjs` 构建完调这里;单独跑 `pnpm run verify` 也只是重读产物,不重建。
 * @module dsh-invest-provider-eastmoney/scripts/verify
 */

import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import {
  CLIENT_FOOTER,
  clientBanner,
} from '../../../packages/dsh-invest/scripts/esbuild-config.mjs';

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const CLIENT_BANNER = clientBanner(pkg.name);

/** 核心/首页只允许 `import type`:产物里出现运行期说明符就是把它们打了两份。 */
const DEP_IMPORT = /(?:from\s+|require\(\s*|import\s+)["'](?:dsh-invest|dsh-invest-home)(?:\/[^"']*)?["']/;

/** 核心浏览器半被打进来的证据(说明符随 bundle 消失,所以查运行期字符串)。 */
const CORE_MARKERS = ['dsh-invest/client', 'dsh-invest.windows', 'dsh-invest-root', 'chart.status.loading'];

/** 浏览器半必须认识的稳定名字:改错一个字的表现是「装了但首页里没有」。 */
const CLIENT_MARKERS = [
  'dsh-invest-home.cards',
  'dsh-invest-home.card-details',
  'hot-stocks',
  'hot-sectors',
  'limit-up',
  'capital-flow',
  'calendar',
  'ma',
];

/** host 半必须真的带上的面:少一个就是「装上没数据」。 */
const HOST_MARKERS = [
  'push2his.eastmoney.com',
  'kline/get',
  'push2.eastmoney.com',
  'clist/get',
  'push2ex.eastmoney.com',
  'getTopicZTPool',
  'api-one-wscn.awtmt.com',
  'macrodatas',
  'datacenter-web.eastmoney.com',
  'RPTA_WEB_BGCZMX',
];

/** 浏览器半不该出现上游主机/HTTP 读取:卡片的数由宿主的 dataset 面推过来。 */
const CLIENT_FORBIDDEN = [
  'push2his.eastmoney.com',
  'push2.eastmoney.com',
  'push2ex.eastmoney.com',
  'api-one-wscn.awtmt.com',
  'datacenter-web.eastmoney.com',
  'datacenter.eastmoney.com',
  'fetchJson',
];

/** 读一个产物;缺失返回 undefined(由调用方折成一条问题)。 */
async function readArtifact(name) {
  try {
    return await readFile(new URL(`../lib/${name}`, import.meta.url), 'utf8');
  } catch {
    return undefined;
  }
}

/**
 * 核对产物与清单。
 * @returns 全部通过时为 true;否则打印问题并返回 false。
 */
export async function verifyArtifacts() {
  const problems = [];
  const indexJs = await readArtifact('index.js');
  const clientJs = await readArtifact('client.js');

  if (indexJs === undefined) problems.push('lib/index.js 不存在(host 半没构建?)');
  if (clientJs === undefined) problems.push('lib/client.js 不存在(client 半没构建?)');

  if (pkg.name !== 'dsh-invest-provider-eastmoney') {
    problems.push(`包名是 ${pkg.name},不是 dsh-invest-provider-eastmoney`);
  }
  if (pkg.dsh?.client?.platform !== 'web') problems.push('清单没有声明 dsh.client.platform = web');
  const inject = pkg.dsh?.client?.inject;
  if (!Array.isArray(inject) || !inject.includes('dsh-invest') || !inject.includes('dsh-invest-home')) {
    problems.push('dsh.client.inject 必须同时声明 dsh-invest 与 dsh-invest-home(包名依赖边)');
  }
  if (pkg.exports?.['./client'] !== './lib/client.js') {
    problems.push('package.json 的 exports["./client"] 不是 ./lib/client.js');
  }
  if (!Array.isArray(pkg.files) || !pkg.files.includes('lib/client.js')) {
    problems.push('package.json 的 files 里没有 lib/client.js');
  }
  if ((pkg.files ?? []).some((one) => one.endsWith('.map'))) {
    problems.push('package.json 的 files 里出现了 *.map —— sourcemap 不该进 npm 包');
  }
  if (pkg.peerDependencies?.react === undefined || pkg.peerDependencies?.['react-dom'] === undefined) {
    problems.push('react / react-dom 没有声明为 peer(客户端半由宿主提供 React)');
  }

  if (indexJs !== undefined) {
    if (indexJs.trim() === '') problems.push('lib/index.js 为空');
    // `dsh-invest/identity` 是唯一允许的运行期值导入；先剥掉再判。
    if (DEP_IMPORT.test(indexJs.replaceAll('dsh-invest/identity', ''))) {
      problems.push('lib/index.js 运行期 import 了核心/首页 —— 只允许 import type（例外：dsh-invest/identity）。');
    }
    for (const marker of HOST_MARKERS) {
      if (!indexJs.includes(marker)) problems.push(`lib/index.js 里没有「${marker}」—— 某个 host 面没被打包。`);
    }
  }

  if (clientJs !== undefined) {
    if (clientJs.trim() === '') problems.push('lib/client.js 为空');
    if (!clientJs.startsWith(CLIENT_BANNER)) {
      problems.push(`lib/client.js 的 banner id 与包名(${pkg.name})不一致 —— Desktop 会拒绝加载。`);
    }
    if (!clientJs.includes(CLIENT_FOOTER.trim())) problems.push('lib/client.js 缺少收尾的 factory footer。');
    /*
     * 浏览器半一条例外也没有。`dsh-invest/identity` 虽然是纯函数，但宿主客户端模块表
     * 只登记每个包的 `./client` 一个 id —— `dsh-invest/identity` 在浏览器里没有行可查，
     * 运行期 require 必然抛错并让整份卡片组件不注册。它必须被打进产物（external 里
     * 只写 `dsh-invest/client`，包名不要再写）。
     */
    if (DEP_IMPORT.test(clientJs)) {
      problems.push('lib/client.js 运行期 import 了核心/首页 —— 只允许 import type；dsh-invest/identity 必须打包进来。');
    }
    for (const marker of CLIENT_MARKERS) {
      if (!clientJs.includes(marker)) problems.push(`lib/client.js 里没有稳定名字「${marker}」`);
    }
    for (const marker of CLIENT_FORBIDDEN) {
      if (clientJs.includes(marker)) problems.push(`lib/client.js 里出现了上游取数标记「${marker}」—— 浏览器半不取数。`);
    }
    if (/https?:\/\/[^"'\s]+\.(?:js|css)/.test(clientJs)) {
      problems.push('lib/client.js 里出现了外部脚本/样式 URL(运行时零 CDN)。');
    }
  }

  // 核心被打进来的证据要两半都查:host 半也只 import type,不该出现核心浏览器半的字符串。
  for (const [file, text] of [['lib/index.js', indexJs], ['lib/client.js', clientJs]]) {
    if (text === undefined) continue;
    for (const marker of CORE_MARKERS) {
      if (text.includes(marker)) problems.push(`${file} 里出现了核心浏览器半标记「${marker}」`);
    }
  }

  if (problems.length > 0) {
    console.warn(`${pkg.name}: 产物自检失败:`);
    for (const problem of problems) console.warn(`  ${problem}`);
    return false;
  }

  const size = (text) => `${Math.round(Buffer.byteLength(text) / 1024)}KB`;
  console.log(
    `${pkg.name}: lib/index.js (${size(indexJs)}) + lib/client.js (${size(clientJs)}) 自检通过;`
    + ` client build id = ${pkg.name}`,
  );
  return true;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ok = await verifyArtifacts();
  if (!ok) process.exitCode = 1;
}
