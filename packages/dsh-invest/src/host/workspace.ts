// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 工作区根解析:当前 **agent 会话**的工作区,不是进程 cwd,也不是 registry 的第一项。
 *
 * ## 优先级(高 → 低)
 *
 * 1. 工具调用方给出的 cwd(`exec.agent.session.header.cwd`);
 * 2. 请求头声明的 session id 对应的 cwd(`ctx.sessions.get(id).header.cwd`);
 * 3. 同一个 session 的持久化 header(`ctx.sessionQuery`)—— 页面可能打开一个
 *    尚未变活的会话;
 * 4. 请求头 `x-dsh-invest-workspace`(客户端已知的工作区);
 * 5. `DSH_INVEST_WORKSPACE` —— 刻意的测试/headless 覆盖;
 * 6. `process.cwd()` —— **只在会话完全拿不到时**才用,并且大声告警。
 *
 * 第 3 步排在会话之后是刻意的:显式覆盖只用于「这里根本没有会话」的部署。
 * 如果让环境变量压过会话,一台设过该变量的机器上所有会话会静默共用一份
 * `chart.json` —— 那正是这次要修的问题。
 *
 * ## 为什么 registry 不是真源
 *
 * `workspaceRegistry` 只知道「哪些目录被登记过」,不知道「当前是哪个会话」。
 * 用它来挑根(例如 `list()[0]`)会让同一台机器上的两个会话读写同一个目录。
 * 这里只把它的 `resolveByPath` 当作**规范化**(符号链接、大小写)使用:失败就
 * 保留原路径,绝不因为 registry 不认识这个目录而改选别的目录。
 *
 * ## 结构类型
 *
 * 本包不依赖任何 `@deepseek-ai/*` 包(见 COMPATIBILITY),所以这里只重述用到的
 * 那几个字段;形状在装进来的时候还要再证一次(见 {@link sessionsOf})。
 *
 * @module dsh-invest/host/workspace
 */

import { isAbsolute } from 'node:path';

/** 会话头里我们用到的字段。 */
export interface SessionHeaderLike {
  /** 绝对路径;宿主创建会话时校验过(相对路径不可能出现在这里,但仍然复核)。 */
  readonly cwd?: unknown;
}

/** 一个活动会话的最小切面。 */
export interface SessionLike {
  readonly header?: SessionHeaderLike;
}

/** 宿主 `ctx.sessions` 的最小切面。 */
export interface SessionsLike {
  get(id: string): SessionLike | undefined;
}

/** 工作区实体的最小切面。 */
export interface WorkspaceLike {
  /** 规范化后的目录路径。 */
  readonly path?: unknown;
}

/** 宿主 `ctx.workspaceRegistry` 的最小切面(只用到路径规范化)。 */
export interface WorkspaceRegistryLike {
  resolveByPath(path: string): Promise<WorkspaceLike | undefined>;
}

/** 宿主 `ctx.sessionQuery` 的最小切面(只读持久化会话头)。 */
export interface SessionQueryLike {
  filterSessions(
    filters: readonly { readonly kind: 'id'; readonly values: readonly string[] }[],
  ): Promise<readonly { readonly header?: { readonly cwd?: unknown } }[]>;
}

/** 一次解析的线索。 */
export interface WorkspaceHints {
  /** 工具调用方的工作区(工具 `exec` 里的 session cwd)。 */
  readonly cwd?: unknown;
  /** HTTP 请求头 `x-dsh-invest-session` 的会话 id。 */
  readonly sessionId?: unknown;
  /** HTTP 请求头 `x-dsh-invest-workspace` 的绝对路径。 */
  readonly workspace?: unknown;
}

/** 解析器依赖。全部做成 getter:两个宿主服务都可能比 `apply` 晚到。 */
export interface WorkspaceResolverDeps {
  /** `ctx.sessions` 服务(可选)。 */
  readonly sessions?: () => SessionsLike | undefined;
  /** `ctx.workspaceRegistry` 服务(可选,只用于规范化)。 */
  readonly workspaces?: () => WorkspaceRegistryLike | undefined;
  /**
   * 持久化会话头的 cwd(可选)。
   *
   * `ctx.sessions` 只含活动会话；页面打开一个已落盘但未加载的会话时，
   * `ctx.sessions.get` 拿不到它，但 `ctx.sessionQuery` 能读到同一份 header。
   */
  readonly persistedCwd?: (sessionId: string) => Promise<unknown> | unknown;
  /** 显式覆盖(可选)。 */
  readonly env?: () => string | undefined;
  /** 最后回退(可选;测试注入)。 */
  readonly cwd?: () => string;
  /** 诊断出口。 */
  readonly warn?: (message: string) => void;
}

/** 工作区根解析器。 */
export interface WorkspaceResolver {
  /**
   * 解析一次工作区根。
   * @param hints - 本次调用的线索(工具 cwd / 请求会话 id)。
   * @returns 绝对路径。
   */
  resolve(hints?: WorkspaceHints): Promise<string>;
}

/**
 * 收窄成 `ctx.sessions` 的形状。
 *
 * `get` 必须是函数;`null`/原始值/缺方法的对象一律当没有这个能力 —— 缺了它只让
 * 请求回退到环境变量/cwd,不该让路由崩掉。
 * @param value - 注入到的服务值。
 * @returns 会话服务,或 undefined。
 */
export function sessionsOf(value: unknown): SessionsLike | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const get = (value as { get?: unknown }).get;
  return typeof get === 'function' ? (value as SessionsLike) : undefined;
}

/**
 * 收窄成 `ctx.workspaceRegistry` 的形状。
 * @param value - 注入到的服务值。
 * @returns 注册表服务,或 undefined。
 */
export function workspaceRegistryOf(value: unknown): WorkspaceRegistryLike | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const resolveByPath = (value as { resolveByPath?: unknown }).resolveByPath;
  return typeof resolveByPath === 'function' ? (value as WorkspaceRegistryLike) : undefined;
}

/**
 * 收窄成 `ctx.sessionQuery` 的形状。
 * @param value - 注入到的服务值。
 * @returns 会话查询服务,或 undefined。
 */
export function sessionQueryOf(value: unknown): SessionQueryLike | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const filterSessions = (value as { filterSessions?: unknown }).filterSessions;
  return typeof filterSessions === 'function' ? (value as SessionQueryLike) : undefined;
}

/**
 * 一个值是不是可以当工作区根的绝对路径。
 *
 * 相对路径**不能**凑合:`chart.json` 会跟着进程的当前目录漂移,而进程目录可能
 * 在两次请求之间变化。忽略时告警,而不是退回上一层之外再猜一个。
 * @param value - 待检查的值。
 * @param source - 诊断里点名来源。
 * @param warn - 诊断出口。
 * @returns 绝对路径,或 undefined。
 */
function absolutePath(
  value: unknown,
  source: string,
  warn: (message: string) => void,
): string | undefined {
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  if (!isAbsolute(value)) {
    warn(`[dsh-invest] 忽略相对路径(${source}):${value}(工作区根必须是绝对路径)`);
    return undefined;
  }
  return value;
}

/**
 * 造一个工作区根解析器。
 * @param deps - 可选的宿主服务与诊断出口。
 * @returns 解析器(每次调用都重新读服务,所以晚到的服务立刻生效)。
 */
export function createWorkspaceResolver(deps: WorkspaceResolverDeps = {}): WorkspaceResolver {
  const warn = deps.warn ?? (() => { /* 没有诊断出口时静默 */ });
  const envOf = deps.env ?? (() => process.env.DSH_INVEST_WORKSPACE);
  const cwdOf = deps.cwd ?? (() => process.cwd());
  /** 没有会话时的回退每个 resolver 只吼一次：轮询接口会把它刷成日志洪水。 */
  let fallbackWarned = false;
  /** 同一个会话的 cwd 缺失也只吼一次；页面轮询会重复同一条。 */
  const warnedSessions = new Set<string>();
  /** 持久化 cwd 的成功结果；避免每次请求都扫一遍 sessionQuery。 */
  const persistedCwds = new Map<string, string>();

  /**
   * 尽力规范化。
   *
   * `resolveByPath` 对不存在的目录会 reject,而「工作区还没建出来」是正常状态;
   * 那种失败不改变已经确定的根,所以吞掉并保留原路径。
   * @param path - 已经是绝对路径的候选根。
   * @returns 规范化后的路径(拿不到就原样)。
   */
  async function canonical(path: string): Promise<string> {
    const registry = deps.workspaces?.();
    if (registry === undefined) return path;
    try {
      const workspace = await registry.resolveByPath(path);
      return absolutePath(workspace?.path, 'workspaceRegistry.resolveByPath', warn) ?? path;
    } catch {
      // 目录不存在 / realpath 失败:候选根仍然是对的,registry 只是不认识它。
      return path;
    }
  }

  return {
    async resolve(hints: WorkspaceHints = {}) {
      const execCwd = absolutePath(hints.cwd, '工具调用的 session cwd', warn);
      if (execCwd !== undefined) return canonical(execCwd);

      const sessionId = typeof hints.sessionId === 'string' && hints.sessionId.trim() !== ''
        ? hints.sessionId
        : undefined;
      if (sessionId !== undefined) {
        const sessionCwd = absolutePath(
          deps.sessions?.()?.get(sessionId)?.header?.cwd,
          `session ${sessionId} 的 cwd`,
          warn,
        );
        if (sessionCwd !== undefined) return canonical(sessionCwd);
        /*
         * 活动会话里没有，不代表会话不存在：页面可能打开的是已落盘、尚未加载
         * 的会话。`ctx.sessionQuery` 读的是同一份 header，不必等它变活。
         */
        const cached = persistedCwds.get(sessionId);
        if (cached !== undefined) return canonical(cached);
        if (deps.persistedCwd !== undefined) {
          let persisted: unknown;
          try {
            persisted = await deps.persistedCwd(sessionId);
          } catch {
            persisted = undefined;
          }
          const persistedCwd = absolutePath(persisted, `session ${sessionId} 的持久化 cwd`, warn);
          if (persistedCwd !== undefined) {
            persistedCwds.set(sessionId, persistedCwd);
            return canonical(persistedCwd);
          }
        }
      }

      /*
       * 请求头里的 workspace 是客户端从 `useSession` 直接拿到的路径。它排在
       * 会话 cwd 之后、env 之前:会话服务可用时会话才是真源;会话服务缺席时,
       * 这条比进程 cwd 可靠得多。
       */
      const headerWorkspace = absolutePath(hints.workspace, '客户端 workspace 头', warn);
      if (headerWorkspace !== undefined) return canonical(headerWorkspace);

      if (sessionId !== undefined && !warnedSessions.has(sessionId)) {
        warnedSessions.add(sessionId);
        // 声明了会话却连持久化头与客户端 workspace 都没有:继续回退,但说清楚
        // 是哪一步没成 —— 否则「为什么文件落在 home」只能靠猜。
        warn(`[dsh-invest] session ${sessionId} 没有可用的 cwd,继续回退(检查 ctx.sessions / sessionQuery / workspace 头)。`);
      }

      const configured = absolutePath(envOf(), 'DSH_INVEST_WORKSPACE', warn);
      if (configured !== undefined) return configured;

      const fallback = cwdOf();
      if (!fallbackWarned) {
        fallbackWarned = true;
        warn(
          `[dsh-invest] 拿不到会话工作区,回退到 process.cwd()(${fallback}):`
          + 'chart.json 与截图可能落在错误的位置(检查 sessions 服务或 x-dsh-invest-session 头)。',
        );
      }
      return fallback;
    },
  };
}
