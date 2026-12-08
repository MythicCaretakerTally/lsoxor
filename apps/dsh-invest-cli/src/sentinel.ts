// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { dshHome } from './endpoint.ts';

/**
 * 湖写锁哨兵：认不出宿主时，也**不许**起第二个。
 *
 * 旧宿主（0.2.0）不写端点记录，于是发现路径在 `$DSH_HOME/invest/hosts` 里一无所获。
 * 但湖写锁（`host/lake/lock.ts`）是**每个版本都写**的，它是唯一一个预先存在的
 * "有人活着"信号。没有这一条，一句 `list` 就会 spawn 第二个宿主：抢走湖写锁、
 * 再跑一遍账户采样 —— 正是 spec §1.3 的头号反目标。
 *
 * 洞要说清：只读的宿主不持锁，所以它只能挡住"当时正握着写锁的那个"。新宿主还有
 * 端点记录兜底；两者合起来覆盖不了"有一个纯读的宿主也在跑"。
 *
 * @module dsh-invest-cli/sentinel
 */

/**
 * 写锁的两条候选路径。
 *
 * 与核心 `lakeRoot` 的两条分支逐字对应（`host/lake/paths.ts`）：工作区里的
 * `.dsh/invest/lake` 存在时优先，否则用 `$DSH_HOME/invest/lake`。核心按"目录存在"
 * 选边，CLI 两处都看 —— 猜错边的代价是多一次 `readFile`，漏看一边的代价是抢锁。
 *
 * `workspace === ''` 时只剩 home 那条：核心的 `lakeRoot` 对空 workspace 也是跳过
 * 工作区分支的。否则 `join('', '.dsh', …)` 会得到一个**相对进程 cwd** 的路径，
 * 那会把"当前目录下的锁"读成一个不存在的湖的写者。
 */
export function lakeLockPaths(env: NodeJS.ProcessEnv, workspace: string): readonly string[] {
  const home = join(dshHome(env), 'invest', 'lake', '.writer.lock');
  if (workspace === '') return [home];
  return [home, join(workspace, '.dsh', 'invest', 'lake', '.writer.lock')];
}

/**
 * 找一个**活着的**写者。两条候选路径里第一个活着的赢。
 *
 * 读不出（不存在、权限、坏 JSON、pid 不是正数）一律当没有写者：一份读不懂的锁
 * 留在那里唯一的作用就是拦住真正该发生的 spawn，而它证明不了任何事。
 */
export async function liveWriter(
  env: NodeJS.ProcessEnv,
  workspace: string,
  alive: (pid: number) => boolean = pidAlive,
): Promise<{ pid: number; path: string } | undefined> {
  for (const path of lakeLockPaths(env, workspace)) {
    const pid = await pidOf(path);
    if (pid === undefined) continue;
    if (alive(pid)) return { pid, path };
  }
  return undefined;
}

/** 锁文件的内容是 `{pid, at}`；只认**正整数** pid。 */
async function pidOf(path: string): Promise<number | undefined> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch {
    // 不存在是"没有写者"的常态；权限之类的读失败同样证明不了有人在写。
    return undefined;
  }

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;

  const pid = (value as { pid?: unknown }).pid;
  // 0 / 负数会被 `kill` 解释成进程组或"所有进程"，探活结果没有意义。
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return undefined;
  return pid;
}

/**
 * 与湖自己的判据一致（`host/lake/lock.ts` 的 `pidAlive`）：**只有 `ESRCH` 是死**。
 *
 * 其它错误（最常见的是 `EPERM`：宿主由另一个用户启动）都按活着处理。反过来写会让
 * 一个看不见的写者被当成死的，于是 CLI 去 spawn 第二个 —— 那是这个模块要防的事，
 * 所以宁可误拒也不误起。
 */
function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}
