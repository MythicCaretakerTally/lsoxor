// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 工作区 `.env`：只读的一层凭据来源。
 *
 * 写永远进全局凭据域；工作区只额外提供一个 `.env` 读取层，让同一台机器上的
 * 工作区可以带自己的 Key 而不改全局值。读取顺序：工作区 `.env` > 启动环境 >
 * 全局凭据域。
 *
 * @module dsh-invest/host/trading/workspace-credentials
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** 一次解析的结果；`source` 只给诊断/界面。 */
export interface WorkspaceSecret {
  readonly value: string;
  readonly source: 'workspace-env';
}

/** 工作区凭据读取层。 */
export interface WorkspaceCredentials {
  /**
   * 读一层工作区 `.env`。
   *
   * `root` 省略时才用构造时的默认根。请求/动作能拿到自己的会话工作区，就必须
   * 显式传进来 —— 进程的 cwd 只代表启动目录（桌面端是 profile 目录），不是用户
   * 当前打开的工作区。
   */
  resolve(ref: string, root?: string): Promise<WorkspaceSecret | undefined>;
}

/** 非空字符串。 */
function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** 读 `.env`；坏行忽略，不因为一个变量写错就让整层消失。 */
function dotenvOf(root: string): Record<string, string> {
  let text: string;
  try {
    text = readFileSync(join(root, '.env'), 'utf8');
  } catch {
    return {};
  }
  const values: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/u.exec(line);
    if (match === null) continue;
    const key = match[1];
    const rawValue = match[2];
    if (key === undefined || rawValue === undefined) continue;
    let value = rawValue.trim();
    if ((value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    const text = textOf(value);
    if (text !== undefined) values[key] = text;
  }
  return values;
}

/**
 * 造一个工作区 `.env` 读取层。
 * @param rootOf - 默认工作区根（调用方没有显式给根时用它）；返回 undefined 表示没有工作区。
 * @returns 只读层。
 */
export function createWorkspaceCredentials(rootOf: () => string | undefined): WorkspaceCredentials {
  return {
    async resolve(ref, root) {
      const workspaceRoot = root ?? rootOf();
      if (workspaceRoot === undefined) return undefined;
      const value = textOf(dotenvOf(workspaceRoot)[ref]);
      return value === undefined ? undefined : { value, source: 'workspace-env' };
    },
  };
}

/** 当前进程的工作区根；没有显式覆盖就是 cwd。 */
export function processWorkspaceRoot(): string | undefined {
  const raw = process.env.DSH_INVEST_WORKSPACE;
  return raw === undefined || raw.trim() === '' ? process.cwd() : raw;
}

/** 一个进程级工作区层（provider 配置与数据读取共用）。 */
export function createProcessWorkspaceCredentials(): WorkspaceCredentials {
  return createWorkspaceCredentials(() => processWorkspaceRoot());
}
