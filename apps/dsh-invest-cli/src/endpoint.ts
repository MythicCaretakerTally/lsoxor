import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

import type { EndpointRecord } from 'dsh-invest';

/**
 * 读宿主写下的端点记录。
 *
 * 写入方在核心（`host/cli-endpoint.ts`），这里只读：CLI 不往宿主的目录里写任何
 * 东西，连"顺手清掉陈旧记录"都不做 —— 两个进程都清理时，唯一的赢家是竞态。
 * 陈旧的判据在这里只用于**跳过**（pid 已死就不探），不落到磁盘。
 *
 * 字段名必须和核心逐字相同；类型由 `import type { EndpointRecord } from 'dsh-invest'`
 * 钉住，运行期只做宽松校验（解析不了的单条记录被忽略，目录不存在当空）。
 */

/**
 * `$DSH_HOME`，缺省 `~/.dsh`。
 *
 * 端点目录（`invest/hosts`）与湖写锁（`invest/lake`）共用这一处解析：两个 home
 * 概念会让 CLI 和宿主各看各的目录。不复用核心的 `dshHome()`：那会把核心拖进
 * 运行期（本包对核心只有类型依赖），而规则只有这一行。
 */
export function dshHome(env: NodeJS.ProcessEnv): string {
  return env.DSH_HOME ?? join(homedir(), '.dsh');
}

/** 端点目录：`$DSH_HOME/invest/hosts`。 */
export function endpointsDir(env: NodeJS.ProcessEnv): string {
  return join(dshHome(env), 'invest', 'hosts');
}

/**
 * 目录里所有**能解析**的记录。坏 JSON、缺 origin/token/pid 的文件一律跳过：
 * 一份读不出地址的记录留在这里唯一的作用就是让下一次读取再失败一次。
 */
export async function readEndpoints(dir: string): Promise<EndpointRecord[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    // 目录不存在是第一次运行的常态，不是错误。
    return [];
  }

  const records = await Promise.all(
    entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map(async (entry) => {
        try {
          return recordOf(JSON.parse(await readFile(join(dir, entry.name), 'utf8')));
        } catch {
          return undefined;
        }
      }),
  );
  return records.filter((record): record is EndpointRecord => record !== undefined);
}

/** 读单独一份记录（`--endpoint <file>`）。读不出/形状不对返回 undefined。 */
export async function readEndpoint(file: string): Promise<EndpointRecord | undefined> {
  try {
    return recordOf(JSON.parse(await readFile(file, 'utf8')));
  } catch {
    return undefined;
  }
}

/**
 * pid 还活着吗。`kill(pid, 0)` 只做存在性与权限检查；`EPERM` 说明进程在、只是
 * 不归当前用户 —— 那也活着（宿主可能由另一个用户启动）。
 */
export function isAlive(pid: number): boolean {
  // 0/负数会被当作进程组或所有进程，探测结果没有意义。
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: unknown }).code === 'EPERM';
  }
}

/**
 * 宽松地收一份记录：只要求"能连"的三个字段，其余给安全的缺省值。
 * 刻意不重演核心的严格校验 —— CLI 是另一个发版节奏的消费者，一份字段更少的旧
 * 记录只要地址与令牌在，仍然值得一试。
 */
function recordOf(value: unknown): EndpointRecord | undefined {
  if (!isRecord(value)) return undefined;
  const origin = value['origin'];
  const token = value['token'];
  const pid = value['pid'];
  if (typeof origin !== 'string' || origin === '') return undefined;
  if (typeof token !== 'string') return undefined;
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return undefined;

  return {
    apiVersion: typeof value['apiVersion'] === 'number' ? value['apiVersion'] : 0,
    origin,
    pid,
    token,
    workspace: typeof value['workspace'] === 'string' ? value['workspace'] : '',
    startedAt: typeof value['startedAt'] === 'number' ? value['startedAt'] : 0,
    version: typeof value['version'] === 'string' ? value['version'] : '',
    build: typeof value['build'] === 'string' ? value['build'] : '',
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
