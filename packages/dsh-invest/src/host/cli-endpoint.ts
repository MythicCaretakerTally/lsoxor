// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 端点记录:宿主进程写下「我在哪、拿什么 token 敲门」,CLI 进程读它。
 *
 * 宿主与 CLI 是**两个进程**,除了一份二进制之外没有别的通道,所以发现只能靠磁盘:
 * `$DSH_HOME/invest/hosts/<pid>.json`。文件名取 pid 只是为了人眼好认,**存活判据
 * 是用记录里的 pid 去探**;残留记录按「pid 已死」清掉,读不成 JSON 的也一并清掉
 * (留着只会让下一个 CLI 再解析失败一次)。
 *
 * 目录放在**全局** home 而不是工作区:同一台机器上可能同时跑着好几个宿主(不同
 * 工作区),CLI 要先看得到全部候选,再按记录里的 `workspace` 挑一个。
 *
 * @module dsh-invest/host/cli-endpoint
 */

import type { Dirent } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dshHome } from './paths.ts';

/** 一份宿主端点记录。CLI 只认这几个字段,加字段等于改契约。 */
export interface EndpointRecord {
  apiVersion: number;
  origin: string;
  pid: number;
  token: string;
  workspace: string;
  startedAt: number;
  version: string;
  build: string;
}

/**
 * 端点目录:与 `lakeRoot` 同一条 home 解析规则(见 `host/paths.ts` 的 `dshHome`)。
 *
 * 这里不复用 `lakeRoot`(它带「工作区优先」与 `lake` 尾段),但 home 必须只有一份
 * 理解 —— 两个 home 概念会让 CLI 和宿主各看各的目录。
 */
export function hostsDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(dshHome(env), 'invest', 'hosts');
}

/**
 * pid 还活着吗。
 *
 * `kill(pid, 0)` 不投递信号,只做存在性与权限检查;`EPERM` 说明进程在、只是不归
 * 当前用户 —— 那也是活着(宿主可能由另一个用户启动),不该被当成陈旧记录删掉。
 */
function isAlive(pid: number): boolean {
  // 0/负数会被解释成「进程组」或「所有进程」,探测结果毫无意义。
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: unknown }).code === 'EPERM';
  }
}

/** 删一份记录;删不掉(权限/竞态)不该让「清理」这一步反过来把写入弄失败。 */
async function discard(file: string): Promise<void> {
  try {
    await rm(file, { force: true });
  } catch {
    /* 留着它,下一次写入会再试一次 */
  }
}

/**
 * 清掉目录里已经不指向活着的宿主进程的记录。
 *
 * 目录不存在是常态(第一次运行),不是错误。坏 JSON 也算陈旧:它的 pid 已经读不出来,
 * 无法判断死活,而唯一能用到它的地方就是「解析后连上去」。
 *
 * 只处理普通文件:一个以 `.json` 结尾的**目录**不是记录,读它必然 `EISDIR`、删它
 * 必然失败 —— 旧实现每次写入都要在这个名字上重试一遍注定失败的删除。
 */
export async function pruneEndpoints(dir: string, alive: (pid: number) => boolean = isAlive): Promise<void> {
  let entries: Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const file = join(dir, entry.name);
    let pid: unknown;
    try {
      pid = (JSON.parse(await readFile(file, 'utf8')) as { pid?: unknown }).pid;
    } catch {
      await discard(file);
      continue;
    }
    if (typeof pid !== 'number' || !alive(pid)) await discard(file);
  }
}

/**
 * 写下本进程的端点记录,返回文件路径。
 *
 * 先清后写:同目录里的死记录必须在这份新记录可见之前消失,否则 CLI 可能先读到一份
 * 指向死进程的 `origin` 并连失败 —— 那看起来会像「宿主挂了」而不是「记录陈旧」。
 *
 * **先写临时文件再改名**:另一个宿主进程可能正在这个目录里 prune,而它按
 * 「读不成 JSON = 陈旧」删文件。原地写会让它读到半份记录、删掉一份**活**记录
 * (它自己的下一次写入就会把死记录连根拔掉)。改名之后,`<pid>.json` 从出现那一刻
 * 就是完整的。临时名带随机段:同一个 pid 的两个 apply(同进程多实例)可能同时写,
 * 共用一个 tmp 名会让第二次 rename 撞上 ENOENT。
 *
 * 权限 0600 是硬要求:记录里有 token,而 `$DSH_HOME` 下的目录默认可能是
 * 0755。写后 `chmod` 覆盖同名旧文件的情况(同名旧文件曾是 0644 时,`mode`
 * 只在创建那一刻生效,不改它)。
 */
export async function writeEndpoint(
  record: EndpointRecord,
  env: NodeJS.ProcessEnv = process.env,
  alive: (pid: number) => boolean = isAlive,
): Promise<string> {
  const dir = hostsDir(env);
  await mkdir(dir, { recursive: true });
  await pruneEndpoints(dir, alive);
  const file = join(dir, `${record.pid}.json`);
  const tmp = join(dir, `${record.pid}.${randomBytes(8).toString('hex')}.json.tmp`);
  await writeFile(tmp, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  await chmod(tmp, 0o600);
  await rename(tmp, file);
  return file;
}

/** 删掉自己写的记录(宿主退出时)。已经不在了也不算错。 */
export async function removeEndpoint(file: string): Promise<void> {
  await rm(file, { force: true });
}

/**
 * 删掉**自己**写的记录 —— 文件名已经被后来的 apply 换成别人的记录时不动它。
 *
 * 同一进程里 apply 可能跑不止一次(会话切换/重载),它们共用 `<pid>.json`:后一个
 * apply 会用自己的新令牌覆盖记录。无条件 `removeEndpoint` 会把**活着的那一份**删掉
 * —— CLI 从此发现不了宿主,而磁盘上看起来像一次正常退出。所以先读回令牌,只删
 * 内容仍属于本次 apply 的那份。读不出(已不在/坏 JSON)也直接返回:清理不该抛错,
 * 坏 JSON 会由下一次写入的 prune 收走。
 */
export async function removeOwnEndpoint(file: string, token: string): Promise<void> {
  let record: { token?: unknown };
  try {
    record = JSON.parse(await readFile(file, 'utf8')) as { token?: unknown };
  } catch {
    return;
  }
  if (record.token !== token) return;
  await removeEndpoint(file);
}

/**
 * 等到 `getOrigin()` 给出一个 origin。
 *
 * getOrigin 抛错与返回空串都是同一个意思(「宿主还没打印出来」),一律重试;只有空白
 * 的字符串也算没就绪(它不是一个能连的地址)。超时返回 `undefined` 而不是抛错 ——
 * 调用方要决定的是「降级还是报错」,不该由一个轮询原语替它决定。
 */
export async function waitForOrigin(
  getOrigin: () => string,
  timeoutMs = 10_000,
  pollMs = 50,
): Promise<string | undefined> {
  // 轮询间隔为 0 会把一个核心跑满;夹到 1ms 比相信调用方便宜。
  const interval = Math.max(1, pollMs);
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const origin = getOrigin();
      if (origin.trim() !== '') return origin;
    } catch {
      /* 还没出现,继续等 */
    }
    const left = deadline - Date.now();
    if (left <= 0) return undefined;
    await new Promise<void>((resolve) => { setTimeout(resolve, Math.min(interval, left)); });
  }
}
