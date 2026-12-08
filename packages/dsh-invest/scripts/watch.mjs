/**
 * 开发态监听构建:`esbuild --watch` 跑两半,并在重建后给出**该做什么**。
 *
 * ## 为什么 watch 不是「顺手加的」
 *
 * host 半是 Node 模块,刷新页面**不会**重新加载它;浏览器半会。所以「改了代码
 * 没生效」有两种完全不同的处置(重启 dsh / 刷新页面),而开发者从界面上分不清
 * 自己撞上的是哪一种。这个脚本在每次重建后直接说明该做哪一步 —— 把这条知识
 * 放在**唯一会触发重建的地方**,而不是写在文档里等人想不起来去查。
 *
 * ## 上一次的 watch
 *
 * pid 记在 `.tmp/watch.pid`:没有它会攒下一堆同时在写的 esbuild,产物内容取决于
 * 谁最后写完 —— 于是「刚才那次改动到底进去了没有」变成一个没人能回答的问题。
 * @module dsh-invest/scripts/watch
 */

import { context } from 'esbuild';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { CLIENT_BUILD, HOST_BUILD } from './esbuild-config.mjs';
import { generateRouteIndex } from './generate-route-index.mjs';

const PID_FILE = '.tmp/watch.pid';

/** 现在几点(日志前缀用)。 */
function stamp() {
  return new Date().toLocaleTimeString('zh-CN', { hour12: false });
}

/**
 * 一个只负责在重建结束时出声的 esbuild 插件。
 * @param label - 日志里的名字(host 半 / 浏览器半)。
 * @param hint - 重建之后该做什么。
 * @returns esbuild 插件。
 */
function notify(label, hint) {
  return {
    name: `dsh-invest-notify-${label}`,
    setup(build) {
      build.onEnd((result) => {
        if (result.errors.length > 0) {
          console.error(`[watch ${stamp()}] ${label} 构建失败 —— 修好之后会自动重试。`);
          return;
        }
        console.log(`[watch ${stamp()}] ${label} 已重建。${hint}`);
      });
    },
  };
}

/**
 * 杀掉上一次的 watch(如果还活着)。
 * @returns 被清掉的 pid,或 undefined。
 */
async function killPrevious() {
  let previous;
  try {
    previous = (await readFile(PID_FILE, 'utf8')).trim();
  } catch {
    return undefined;
  }
  if (!/^\d+$/.test(previous)) {
    await rm(PID_FILE, { force: true });
    return undefined;
  }
  try {
    process.kill(Number(previous), 0);
    process.kill(Number(previous));
    console.log(`[watch] 已停掉上一次的 watch(pid ${previous})。`);
  } catch {
    // 进程已经不在了 —— 只是有一个过期的 pid 文件。
  }
  await rm(PID_FILE, { force: true });
  return previous;
}

await generateRouteIndex();
await mkdir('.tmp', { recursive: true });
await killPrevious();
await writeFile(PID_FILE, `${process.pid}\n`);

console.log(
  '[watch] 监听中。host 半改动需要**重启 dsh**(Node 模块不参与页面刷新);'
  + '浏览器半改动**刷新页面**即可。',
);

const host = await context({
  ...HOST_BUILD,
  logLevel: 'warning',
  plugins: [notify('host 半 (lib/index.js)', '→ 需要重启 dsh 才会生效。')],
});
const client = await context({
  ...CLIENT_BUILD,
  logLevel: 'warning',
  plugins: [notify('浏览器半 (lib/client.js)', '→ 刷新页面即可生效。')],
});

await host.watch();
await client.watch();

/** 收尾:撤掉两个 context 与 pid 文件(只在自己还是当前 watch 时删)。 */
async function shutdown() {
  await Promise.allSettled([host.dispose(), client.dispose()]);
  try {
    const current = (await readFile(PID_FILE, 'utf8')).trim();
    if (current === String(process.pid)) await rm(PID_FILE, { force: true });
  } catch {
    /* 文件已不在 */
  }
  process.exit(0);
}

process.on('SIGINT', () => { void shutdown(); });
process.on('SIGTERM', () => { void shutdown(); });
