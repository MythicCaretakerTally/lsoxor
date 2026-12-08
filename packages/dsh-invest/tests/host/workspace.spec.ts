// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 工作区根解析:优先级、相对路径的拒绝、registry 只做规范化。
 *
 * 这里钉的是**这一次要修的 bug**:两个会话必须解析到两个根。所以用例不只测
 * 「拿到一个值」,还测「拿到的是哪一步的值」以及「哪一步被跳过了、为什么」。
 * @module tests/host/workspace
 */

import { afterEach, describe, expect, test } from 'vitest';
import {
  createWorkspaceResolver,
  sessionsOf,
  workspaceRegistryOf,
  type WorkspaceRegistryLike,
} from '../../src/host/workspace.ts';

/** 各层候选根(相互不同,断言才能区分是哪一层赢)。 */
const EXEC_CWD = '/exec/ws';
const SESSION_CWD = '/session/ws';
const CANONICAL_CWD = '/canonical/ws';
const WORKSPACE_WS = '/header/ws';
const ENV_WS = '/env/ws';
const FALLBACK = '/fallback';

/** 造一个解析器;默认四层都在,用例只覆写关心的那一层。 */
function make(overrides: {
  sessions?: () => ReturnType<typeof sessions>;
  workspaces?: () => WorkspaceRegistryLike | undefined;
  persistedCwd?: (sessionId: string) => Promise<unknown> | unknown;
  env?: () => string | undefined;
  cwd?: () => string;
  warn?: (message: string) => void;
} = {}): { resolve: (hints?: object) => Promise<string>; warnings: string[] } {
  const warnings: string[] = [];
  const resolver = createWorkspaceResolver({
    sessions: overrides.sessions ?? (() => sessions()),
    ...(overrides.workspaces === undefined ? {} : { workspaces: overrides.workspaces }),
    ...(overrides.persistedCwd === undefined ? {} : { persistedCwd: overrides.persistedCwd }),
    env: overrides.env ?? (() => ENV_WS),
    cwd: overrides.cwd ?? (() => FALLBACK),
    warn: overrides.warn ?? ((message) => { warnings.push(message); }),
  });
  return { resolve: (hints) => resolver.resolve(hints), warnings };
}

/** 默认的会话服务:`s1` 有 cwd,其余查不到。 */
function sessions(): { get(id: string): { header?: { cwd?: unknown } } | undefined } {
  return {
    get: (id) => (id === 's1' ? { header: { cwd: SESSION_CWD } } : undefined),
  };
}

const previousEnv = process.env.DSH_INVEST_WORKSPACE;

afterEach(() => {
  if (previousEnv === undefined) delete process.env.DSH_INVEST_WORKSPACE;
  else process.env.DSH_INVEST_WORKSPACE = previousEnv;
});

describe('优先级', () => {
  test('工具 exec 的 cwd 压过会话、env 与进程 cwd', async () => {
    const { resolve, warnings } = make();
    expect(await resolve({ cwd: EXEC_CWD, sessionId: 's1' })).toBe(EXEC_CWD);
    expect(warnings).toEqual([]);
  });

  test('没有 exec cwd 时用会话的 cwd(不是 env)', async () => {
    const { resolve, warnings } = make();
    expect(await resolve({ sessionId: 's1' })).toBe(SESSION_CWD);
    expect(warnings).toEqual([]);
  });

  test('没有会话服务时,客户端 workspace 头压过 env 与进程 cwd', async () => {
    const { resolve } = make();
    expect(await resolve({ workspace: WORKSPACE_WS })).toBe(WORKSPACE_WS);
  });

  test('会话 cwd 仍然压过 workspace 头', async () => {
    const { resolve } = make();
    expect(await resolve({ sessionId: 's1', workspace: WORKSPACE_WS })).toBe(SESSION_CWD);
  });

  test('没有会话时用显式的 env 覆盖', async () => {
    const { resolve } = make();
    expect(await resolve({})).toBe(ENV_WS);
  });

  test('四层都没有才回退进程 cwd,并且告警', async () => {
    const { resolve, warnings } = make({ env: () => undefined });
    expect(await resolve()).toBe(FALLBACK);
    expect(warnings.join('\n')).toContain('process.cwd');
  });

  test('会话存在时绝不静默用进程 cwd(库会话>env>cwd 的次序)', async () => {
    const { resolve, warnings } = make({ env: () => undefined });
    expect(await resolve({ sessionId: 's1' })).toBe(SESSION_CWD);
    expect(warnings).toEqual([]);
  });

  test('从持久化会话头补 cwd:不告警', async () => {
    const { resolve, warnings } = make({
      persistedCwd: (id) => (id === 'persisted' ? '/persisted/ws' : undefined),
    });
    expect(await resolve({ sessionId: 'persisted' })).toBe('/persisted/ws');
    expect(warnings).toEqual([]);
  });

  test('会话 cwd 缺失但有 workspace 头:用头,不告警', async () => {
    const { resolve, warnings } = make();
    expect(await resolve({ sessionId: 'nope', workspace: WORKSPACE_WS })).toBe(WORKSPACE_WS);
    expect(warnings).toEqual([]);
  });

  test('声明了 session 但查不到 cwd:告警并继续回退', async () => {
    const { resolve, warnings } = make();
    expect(await resolve({ sessionId: 'nope' })).toBe(ENV_WS);
    expect(warnings.join('\n')).toContain('nope');
    expect(warnings.join('\n')).toContain('没有可用的 cwd');
  });

  test('同一个会话只告警一次', async () => {
    const { resolve, warnings } = make();
    await resolve({ sessionId: 'nope' });
    await resolve({ sessionId: 'nope' });
    expect(warnings.filter((message) => message.includes('nope'))).toHaveLength(1);
  });

  test('持久化 cwd 读取失败时继续回退,不崩', async () => {
    const { resolve } = make({
      persistedCwd: async () => { throw new Error('backend down'); },
    });
    expect(await resolve({ sessionId: 'nope', workspace: WORKSPACE_WS })).toBe(WORKSPACE_WS);
  });

  test('空会话 id / 空 env 按「没有」处理', async () => {
    const { resolve } = make({ env: () => '' });
    expect(await resolve({ sessionId: '   ' })).toBe(FALLBACK);
  });
});

describe('相对路径', () => {
  test('workspace 头是相对路径:告警、跳过,改用 env', async () => {
    const { resolve, warnings } = make();
    expect(await resolve({ workspace: 'relative/ws' })).toBe(ENV_WS);
    expect(warnings.join('\n')).toContain('忽略相对路径');
  });

  test('exec cwd 是相对路径:告警、跳过,改用会话 cwd', async () => {
    const { resolve, warnings } = make();
    expect(await resolve({ cwd: 'relative/ws', sessionId: 's1' })).toBe(SESSION_CWD);
    expect(warnings.join('\n')).toContain('忽略相对路径');
    expect(warnings.join('\n')).toContain('relative/ws');
  });

  test('会话 cwd 是相对路径:告警、跳过,改用 env', async () => {
    const sessionsWithRelative = () => ({ get: () => ({ header: { cwd: 'relative/session' } }) });
    const { resolve, warnings } = make({ sessions: sessionsWithRelative });
    expect(await resolve({ sessionId: 's1' })).toBe(ENV_WS);
    expect(warnings.join('\n')).toContain('忽略相对路径');
    expect(warnings.join('\n')).toContain('relative/session');
  });

  test('env 是相对路径:告警、跳过,回退进程 cwd', async () => {
    const { resolve, warnings } = make({ env: () => 'relative/env' });
    expect(await resolve()).toBe(FALLBACK);
    const text = warnings.join('\n');
    expect(text).toContain('DSH_INVEST_WORKSPACE');
    expect(text).toContain('relative/env');
    expect(text).toContain('process.cwd');
  });

  test('非字符串/空白 cwd 直接被忽略(不产生相对路径告警)', async () => {
    const { resolve, warnings } = make({ env: () => ENV_WS });
    expect(await resolve({ cwd: undefined, sessionId: 42 })).toBe(ENV_WS);
    expect(warnings).toEqual([]);
    expect(await resolve({ cwd: '   ' })).toBe(ENV_WS);
  });
});

describe('workspaceRegistry 只做规范化', () => {
  test('resolveByPath 给的 canonical path 胜出', async () => {
    const registry: WorkspaceRegistryLike = {
      resolveByPath: async (path: string) => (path === EXEC_CWD ? { path: CANONICAL_CWD } : undefined),
    };
    const { resolve } = make({ workspaces: () => registry });
    expect(await resolve({ cwd: EXEC_CWD })).toBe(CANONICAL_CWD);
  });

  test('会话 cwd 也会被规范化', async () => {
    const registry: WorkspaceRegistryLike = {
      resolveByPath: async () => ({ path: CANONICAL_CWD }),
    };
    const { resolve } = make({ workspaces: () => registry });
    expect(await resolve({ sessionId: 's1' })).toBe(CANONICAL_CWD);
  });

  test('registry 不认识这个目录(返回 undefined)时保留原路径', async () => {
    const { resolve } = make({ workspaces: () => ({ resolveByPath: async () => undefined }) });
    expect(await resolve({ cwd: EXEC_CWD })).toBe(EXEC_CWD);
  });

  test('resolveByPath 抛错(目录还不存在)时保留原路径', async () => {
    const { resolve } = make({
      workspaces: () => ({
        resolveByPath: async () => {
          throw new Error('ENOENT');
        },
      }),
    });
    expect(await resolve({ cwd: EXEC_CWD })).toBe(EXEC_CWD);
  });

  test('registry 返回相对路径时拒绝它,保留原路径并告警', async () => {
    const { resolve, warnings } = make({
      workspaces: () => ({ resolveByPath: async () => ({ path: 'canonical/relative' }) }),
    });
    expect(await resolve({ cwd: EXEC_CWD })).toBe(EXEC_CWD);
    expect(warnings.join('\n')).toContain('canonical/relative');
  });
});

describe('默认依赖', () => {
  test('env 与 cwd 缺省读 process;warn 缺省静默', async () => {
    process.env.DSH_INVEST_WORKSPACE = '/tmp/env-workspace';
    expect(await createWorkspaceResolver().resolve()).toBe('/tmp/env-workspace');

    delete process.env.DSH_INVEST_WORKSPACE;
    expect(await createWorkspaceResolver().resolve()).toBe(process.cwd());
  });
});

describe('服务形状再证', () => {
  test('sessionsOf 只认带 get 函数的对象', () => {
    const sessions = { get: () => undefined };
    expect(sessionsOf(sessions)).toBe(sessions);
    for (const value of [undefined, null, 1, 'x', {}, { get: 1 }]) {
      expect(sessionsOf(value)).toBeUndefined();
    }
  });

  test('没有会话时 process.cwd 回退告警只打一次（轮询不刷日志）', async () => {
    const { resolve, warnings } = make({ env: () => undefined });
    await resolve();
    await resolve();
    await resolve();
    expect(warnings.filter((message) => message.includes('拿不到会话工作区'))).toHaveLength(1);
  });

  test('workspaceRegistryOf 只认带 resolveByPath 函数的对象', () => {
    const registry = { resolveByPath: async () => undefined };
    expect(workspaceRegistryOf(registry)).toBe(registry);
    for (const value of [undefined, null, 1, 'x', {}, { resolveByPath: 'x' }]) {
      expect(workspaceRegistryOf(value)).toBeUndefined();
    }
  });
});
