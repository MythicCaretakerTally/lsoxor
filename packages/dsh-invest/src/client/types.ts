// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半的宿主类型最小重述:不 value-import 任何 `@deepseek-ai/*` 包,
 * 只声明**我们真的用到**的那几个面(与各宿主包的公开契约一致)。
 *
 * 为什么不用宿主的类型包:它们是 external 依赖,为了几个接口去建立一条运行时
 * 拓扑约束(以及它在模块图里的顺序要求)不划算。代价是这些声明会随宿主演进而
 * 失真 —— 所以**每个面在使用点都要再证一次形状**(见 `services.ts`),而不是
 * 声明完就当它是真的。
 * @module dsh-invest/client/types
 */

/** tab 类型注册定义(公开契约的子集)。 */
export interface TabTypeDefinition {
  id: string;
  kind: string;
  priority?: 'extension' | 'builtin' | 'fallback';
  title: (address?: string) => string;
  patterns?: readonly string[];
  canOpen?: (address: string) => boolean;
  guide?: readonly {
    id?: string;
    order: number;
    title: () => string;
    description?: () => string;
    icon?: unknown;
  }[];
  keepMounted?: boolean;
}

/**
 * 会话快照里我们用到的字段。
 *
 * `sidebar.right.pane.tab` 的标准 prop `useSession` 是一个选择器 hook;本插件从
 * 它读会话 id(请求头 + WS 绑定)。
 *
 * `session` 是**可选**的:宿主当前公开的 `SessionSnapshot` 声明里只有 `sessionId`,
 * 没有 header —— 所以这里按「可能有」声明,读不到就只报会话 id,工作区由
 * {@link SessionsSnapshotLike} 那条路补上。把缺字段当成错误会让新老宿主的升级
 * 顺序被卡住。
 */
export interface SessionSnapshotLike {
  readonly sessionId?: unknown;
  readonly session?: {
    readonly header?: {
      readonly cwd?: unknown;
    };
  };
}

/** `useSession(selector)` 的结构类型。 */
export type SessionSelectorLike = (
  selector: (snapshot: SessionSnapshotLike) => unknown,
) => unknown;

/**
 * 会话**列表**快照里我们用到的字段。
 *
 * 工作区的真源是这里,不是 `useSession`:后者的 snapshot 是客户端会话控制器
 * 持有的 `Session` 对象(只有 `sessionId` 与投影,没有 `header`)。宿主自己的界面
 * 一律用 `useSessions((s) => s.byId[id]?.cwd)` 读 cwd —— 我们跟着这条走。
 *
 * 这也是「自选面板读不到数据」的成因:`useSession` 那条路永远读不到 cwd,
 * 请求既不带 workspace 头,面板也拿不到工作区,于是退回全局自选。
 */
export interface SessionsSnapshotLike {
  readonly byId?: Record<string, {
    readonly cwd?: unknown;
    /** 持久化的标题；宿主还没投影出来时缺席。 */
    readonly title?: unknown;
    /** 人看的名字：标题 → 项目目录名 → 会话 id。 */
    readonly displayTitle?: unknown;
    /** 宿主侧是否还有活的 Agent。 */
    readonly running?: unknown;
    /** 最后一次活动时间。 */
    readonly updatedAt?: unknown;
  } | undefined>;
}

/** `useSessions(selector)` 的结构类型。 */
export type SessionsSelectorLike = (
  selector: (snapshot: SessionsSnapshotLike) => unknown,
) => unknown;

/**
 * `sidebar.right.pane.tab` 正文组件收到的会话面。
 *
 * 宿主同时给 `sessionId`(直接值)、`useSession`(单个会话的选择器 hook)与
 * `useSessions`(会话列表的选择器 hook);前者优先,列表那份补工作区。
 * 全缺时请求不带会话头,Host 回退到环境变量/cwd 并告警。
 */
export interface TabSessionProps {
  readonly sessionId?: unknown;
  readonly useSession?: SessionSelectorLike;
  readonly useSessions?: SessionsSelectorLike;
}

/** 右侧栏 tab 注册表。 */
export interface SidebarRightTabsLike {
  register(definition: TabTypeDefinition): () => void;
  openTab?(kind: string, options?: Record<string, unknown>): void;
  /**
   * 在册的类型(宿主的公开读面)。{@link tabTypeSeated} 用它探测同 id 重复。
   * **可选**:旧宿主没有它,探测就退化为「不在册」,由注册处的 try/catch 兜底。
   */
  entries?(): readonly TabTypeDefinition[];
}

/** 宿主 renderSlot 的最小结构面；只有声明了 children 的 slot 组件才拿得到。 */
export interface RenderSlotOptions {
  readonly only?: string;
  readonly fallback?: unknown;
}
export type RenderSlot = (key: string, owner?: object, options?: RenderSlotOptions) => unknown;

/** 席位系统。 */
export interface SlotsLike {
  inject(name: string, fn: () => (() => void) | void): () => void;
  register(spec: Record<string, unknown>, component: unknown): () => void;
  /**
   * 席位账本的原始条目视图。二次挂载守卫要读它 —— 见 `services.ts` 的
   * `entrySeated`。**可选**:旧面没有它,守卫就退化为「放行」。
   */
  entries?(name: string): unknown;
  /** 宿主 ui-slots 的标准 props 源；旧面没有时降级。 */
  provideRoot?(contribution: { readonly props?: Readonly<Record<string, unknown>> }): () => void;
}

/** 语言快照(只声明我们用到的字段)。 */
export interface LocaleSnapshot {
  /** 当前活动语言 id,例如 `'zh'`。 */
  active: string;
  /** 每次字典注册或语言切换都自增;用于外部 store 的身份判定。 */
  revision?: number;
}

/** 语言服务面(`ctx.locale`)。 */
export interface LocaleFace {
  register(namespace: string, dicts: Record<string, Record<string, string>>): () => void;
  bind(namespace: string): (key: string, params?: Record<string, string | number>) => string;
  getSnapshot(): LocaleSnapshot;
  subscribe(listener: () => void): () => void;
}

/** 一个设置命名空间的同步快照(只声明我们用到的字段)。 */
export interface SettingsSnapshot {
  status: 'loading' | 'ready' | 'unavailable';
  value: unknown;
  writable: boolean;
}

/** 绑定到某个设置命名空间的表单。 */
export interface SettingsScopeLike {
  getSnapshot(): SettingsSnapshot;
  subscribe(listener: () => void): () => void;
  set(field: string, value: unknown): Promise<unknown>;
}

/** `ctx.configForms` 服务面。 */
export interface ConfigFormsFace {
  get(namespace: string): SettingsScopeLike;
  whileServed(namespaces: readonly string[], register: () => () => void): () => void;
}

/** 客户端 cordis context 的最小切面。 */
export interface ClientCtx {
  effect(fn: () => (() => void) | void, label?: string): void;
  /**
   * cordis 内建的日志服务。**可选**:测试替身与受限部署可能没有它,那时退回
   * console。我们只做结构探测,不向宿主包要类型。
   */
  logger?: unknown;
  /**
   * 可选服务访问。cordis 会拒绝访问未在 inject 里声明的服务属性,
   * 可选服务必须走 get()。
   */
  get?(name: string): unknown;
  /**
   * 对外提供一个服务面(子插件靠它拿到 `ctx.invest`)。
   *
   * **可选**,而且失败也不该挡住本插件:提供不出去只意味着没有子插件能挂上来,
   * 界面照常。与它同族的 `set` / `on-provide` 我们不用,所以不声明 ——
   * 少一处会随宿主漂移的表面。
   */
  provide?(name: string, value: unknown): void;
  on?(event: string, listener: (...args: unknown[]) => void): () => void;
  inject?(
    deps: readonly string[],
    fn: (injected: { get(name: string): unknown }) => (() => void) | void,
  ): { dispose?: () => void } | void;
  slots?: SlotsLike;
  locale?: LocaleFace;
  sidebarRightTabs?: SidebarRightTabsLike;
}
