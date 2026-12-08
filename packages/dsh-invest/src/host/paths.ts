// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主路径规则里**跨模块共享**的那几条:投资数据根、`DSH home` 与插件自己的全局缓存。
 *
 * 端点记录(`$DSH_HOME/invest/hosts`)、行情湖(`$DSH_HOME/invest/lake`)与
 * 各模块的工作区数据必须落在同一套根下 —— 两个模块各写一遍 `DSH_HOME ?? ~/.dsh`,
 * 结果就是 CLI 与宿主在 `DSH_HOME` 未设置时看同一个目录、设了之后各看各的。
 * 所以只留这一份。
 *
 * 依赖只有 node 内建:湖的路径模块要 import 它,不能因此把 home 解析变成有环的。
 * @module dsh-invest/host/paths
 */

import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * 投资数据在工作区里的相对段。
 *
 * 单个工作区只有这一个数据根:图库、设置、缓存、自选、交易数据与行情湖都在它下面。
 */
export const INVEST_SEGMENTS = ['.dsh', 'invest'] as const;

/**
 * 工作区里的投资数据根。
 * @param root - 工作区根。
 * @returns `<root>/.dsh/invest`(不保证存在)。
 */
export function investDir(root: string): string {
  return join(root, ...INVEST_SEGMENTS);
}

/**
 * DSH 的全局 home。
 * @param env - 读 `DSH_HOME` 的环境;缺省是进程环境。
 * @returns 绝对路径(不保证存在)。
 */
export function dshHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.DSH_HOME ?? join(homedir(), '.dsh');
}

/**
 * 全局投资 home:与 `cache/`、`lake/`、`logs/` 同级。
 * @param env - 读 `DSH_HOME` 的环境;缺省是进程环境。
 * @returns 绝对路径(不保证存在)。
 */
export function globalInvestDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(dshHome(env), 'invest');
}

/**
 * 插件自己的全局缓存段:与工作区的 `<workspace>/.dsh/invest/cache/` 同形。
 *
 * 根必须跟 {@link dshHome} 走,否则设了 `DSH_HOME` 之后缓存会落到用户的真实 home。
 * provider 级缓存(`invest/cache/viben.sqlite`)也在这一段。
 * @param env - 读 `DSH_HOME` 的环境;缺省是进程环境。
 * @returns 绝对路径(不保证存在)。
 */
export function globalCacheDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(globalInvestDir(env), 'cache');
}
