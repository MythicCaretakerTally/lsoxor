/**
 * 重启本地 dsh web:先停掉在跑的实例,再起一个 `--no-open` 的。
 *
 * 为什么需要它:host 半是 Node 模块,**只有重启进程才会重新加载**。开发时反复
 * 「kill 一个我不知道 pid 的进程」是纯摩擦,而且漏杀一个会让端口上留着旧版本 ——
 * 表现是「代码改了但没生效」,却去查了一个小时构建。
 * @module dsh-invest/scripts/web
 */

import { execFileSync, spawn } from 'node:child_process';
import { dshWebPattern, resolveDshBin } from './dsh-bin.mjs';

/** 本脚本要用的 dsh（`DSH_BIN` 可覆盖，解析见 `dsh-bin.mjs`）。 */
const DSH = resolveDshBin();

/** 在跑的 `dsh web` 进程列表。 */
function runningPids() {
  try {
    return execFileSync('pgrep', ['-f', dshWebPattern(DSH)], { encoding: 'utf8' })
      .split('\n')
      .map((one) => one.trim())
      .filter((one) => /^\d+$/.test(one) && one !== String(process.pid));
  } catch {
    // pgrep 没有匹配时退出码是 1 —— 那是「没有在跑」,不是错误。
    return [];
  }
}

/**
 * 等进程消失。
 * @param pid - 进程号。
 * @param timeoutMs - 最长等待。
 * @returns 是否已退出。
 */
async function waitGone(pid, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      process.kill(Number(pid), 0);
    } catch {
      return true;
    }
    await new Promise((resolve) => { setTimeout(resolve, 100); });
  }
  return false;
}

let version;
try {
  version = execFileSync(DSH, ['--version'], { encoding: 'utf8' }).trim();
} catch {
  console.error(`[web] 找不到可执行的 dsh：${DSH}。用 DSH_BIN 指定别的路径，或先安装 @deepseek-ai/dsh。`);
  process.exit(1);
}
console.log(`[web] dsh: ${DSH} (${version})`);

const pids = runningPids();
if (pids.length > 0) {
  console.log(`[web] 停掉在跑的 dsh web(pid ${pids.join(' ')}）。`);
  for (const pid of pids) {
    try {
      process.kill(Number(pid));
    } catch {
      /* 已经退出了 */
    }
  }
  for (const pid of pids) {
    if (!(await waitGone(pid))) {
      console.warn(`[web] pid ${pid} 没在 5 秒内退出,继续启动(端口可能被占用)。`);
    }
  }
} else {
  console.log('[web] 没有在跑的 dsh web。');
}

/*
 * 不 `--open`:启动时打印的那条 URL 带一次性 token,而**打开哪一个**应当由开发者
 * 决定(有时要在已经登录的浏览器里刷新,而不是新开一个)。
 * 用 inherit 让 dsh 自己的启动输出(含 token URL)原样透出来。
 */
const child = spawn(DSH, ['web', '--no-open'], { stdio: 'inherit' });
child.on('exit', (code) => { process.exit(code ?? 0); });
