// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 工作空间的作用域。
 *
 * ## 三种作用域,而它们不是同一层的东西
 *
 * | 作用域 | 是什么 | 典型内容 |
 * |---|---|---|
 * | `workspace` | **DSH 的工作区**(一个项目/目录) | **数据源配置**、dashboard 状态、自选与持仓、布局 |
 * | `session` | 一段对话 | 绑在某次对话上的窗口、临时视图 |
 * | `global` | 不分工作区 | 跨工作区常驻的盯盘窗口 |
 *
 * ⚠️ **`workspace` 是数据边界,不是窗口布局的边界。** 一开始我把"工作空间"理解成
 * "一套窗口布局的容器",那是错的:工作区在宿主里是一个**数据作用域** ——
 * 换个工作区就是换一套数据源与一套 dashboard 状态。窗口布局跟着它走,是因为
 * 布局描述的是"我在这里看什么",而不是反过来。
 *
 * 这条决定了数据面怎么分片:数据源的注册与存储的 domain 都要**按工作区分区**,
 * 否则同一个部署里两个工作区会互相看到对方的数据源。
 *
 * 实现只有几个纯函数,所以单独成模块 —— 于是 `types.ts` 可以保持**纯类型**
 * (没有可插桩的运行时面,覆盖率配置把它排除),而这里的一切都会被测到。
 * @module dsh-invest/client/invest/scope
 */

/** 作用域的三种取值。 */
export type InvestScopeKind = 'global' | 'workspace' | 'session';

/**
 * 一个作用域。
 *
 * 为什么用"判别联合 + 可空字段"而不是三个独立类型:调用点几乎总是
 * "拿到一个 scope 往下传",而不是"分别处理三种 scope"。把 id 压成可空字段,
 * 让唯一需要分支的地方(拼 key)只有一处。
 */
export interface InvestScope {
  /** 是哪一种。 */
  readonly kind: InvestScopeKind;
  /** 工作区 id;`global` 时为 `null`,其余为对应的 id。 */
  readonly workspaceId: string | null;
  /** 会话 id;只有 `session` 有。 */
  readonly sessionId: string | null;
}

/** 全局作用域(跨工作区常驻的盯盘窗口)。 */
export function globalScope(): InvestScope {
  return { kind: 'global', workspaceId: null, sessionId: null };
}

/**
 * 工作区作用域。
 *
 * **数据源与 dashboard 状态挂在这一层**:换工作区 = 换一套数据源。
 * @param workspaceId - 宿主的工作区 id。
 * @returns 作用域。
 */
export function workspaceScope(workspaceId: string): InvestScope {
  return { kind: 'workspace', workspaceId, sessionId: null };
}

/**
 * 会话作用域。
 * @param sessionId - 会话 id。
 * @param workspaceId - 该会话所属的工作区;知道就带上(它是数据面的归属依据)。
 * @returns 作用域。
 */
export function sessionScope(sessionId: string, workspaceId: string | null = null): InvestScope {
  return { kind: 'session', workspaceId, sessionId };
}

/**
 * 作用域的稳定键。
 *
 * 用它做 `Map` 的键与持久化记录的键 —— 注意**它不能直接当 storage domain 的记录键**:
 * 那个键受 `[a-zA-Z0-9_-]+` 限制,而这里有 `:`。落盘时还要过一次编码
 * (见 `host/storage/shape.ts` 的 `toRecordKey`)。
 * @param scope - 作用域。
 * @returns 稳定字符串。
 */
export function scopeKey(scope: InvestScope): string {
  if (scope.kind === 'global') return 'global';
  if (scope.kind === 'workspace') return `workspace:${scope.workspaceId ?? ''}`;
  return `session:${scope.sessionId ?? ''}`;
}
