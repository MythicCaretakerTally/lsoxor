// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 「把窗口切到某个会话」这一能力的持有者(`ctx.uiWorkspace.openSession`)。
 *
 * ## 为什么要绕一层
 *
 *  · 它是**可选**服务:精简外壳里没有 `uiWorkspace`,那时只能如实说「这个部署
 *    不能切」,而不是让整个插件 pending(见 AGENTS「服务注入的判据」);
 *  · 它**晚于**壳到达:cordis 的动态注入在服务出现时才回调,而壳在 `apply` 里
 *    就建好了。引擎持有者(`locale-source`)是同一种形状,这里沿用同一手法。
 *
 * 服务面跨版本会漂:这里只认「`openSession` 是函数」这一条,别的成员一概不碰。
 * @module dsh-invest/client/navigation
 */

/** 宿主 `uiWorkspace` 面里我们会用到的那一部分。 */
export interface UiWorkspaceFace {
  /** 选中一个会话并显示它的对话(宿主文档原话:one UI navigation action)。 */
  openSession?(target: string): void;
  /** 建/复用一个空白会话并把 prompt 预填进输入框(宿主公开的调度口子)。 */
  startSession?(workspaceId?: string, options?: {
    readonly prompt?: string;
    readonly whenDraftExists?: 'append' | 'replace' | 'keep';
    readonly agentPreset?: string;
  }): void;
}

/** 宿主 `pluginNavigation` 面里我们会用到的那一部分。 */
export interface PluginNavigationFace {
  /** 打开 Plugins 主列表，不改变当前会话。 */
  openList?(): void;
  /** 打开某一个 bundle 的详情页，不改变当前会话。 */
  openBundle?(packageName: string): void;
}

/** 当前可用的「切会话」函数;`undefined` = 这个部署没有这个能力。 */
let openSessionFn: ((sessionId: string) => void) | undefined;
let startSessionFn: UiWorkspaceFace['startSession'] | undefined;

/**
 * 打开一个右侧栏资源(文件 / 目录)的函数。
 *
 * 与 `openSession` 同一类能力、同一个理由绕一层:它是可选服务,而且**晚于**壳到达。
 * 页面拿到的是「当前有没有这条路」,不是一个可能为 undefined 的 `ctx`。
 */
let openResourceFn: ((address: string, options?: SidebarResourceOptions) => void) | undefined;
let openPluginListFn: (() => void) | undefined;
let openPluginBundleFn: ((packageName: string) => void) | undefined;
const listeners = new Set<() => void>();

/** 打开资源时宿主要的落位参数(这里只声明本插件用到的两项)。 */
export interface SidebarResourceOptions {
  /** 指定 tab 类型;目录用 `files` 才能进文件树,而不是被文档预览认领。 */
  readonly kind?: string;
  readonly params?: Readonly<Record<string, unknown>>;
}

/** 一次打开的结果。失败要能区分「没有这个能力」与「调用炸了」。 */
export type SidebarResourceOpenResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly cause: 'unavailable' | 'failed'; readonly message?: string };

/** 通知订阅者能力面变了(壳与批准框都要跟着刷新可用性)。 */
function notify(): void {
  for (const listener of listeners) listener();
}

/**
 * 收下宿主给的能力面。
 *
 * 形状不符时**当作没有**:一个只会抛错的面比缺席更糟 —— 调用方得靠猜才知道
 * 「这个部署做不到」还是「这次调用炸了」。
 * @param face - `ctx.uiWorkspace`(形状不明);`undefined` = 服务走了。
 */
export function setUiWorkspace(face: UiWorkspaceFace | undefined): void {
  const openSession = face?.openSession;
  const next = typeof openSession === 'function'
    ? (sessionId: string): void => { openSession.call(face, sessionId); }
    : undefined;
  const startSession = face?.startSession;
  const nextStart = typeof startSession === 'function'
    ? (workspaceId?: string, options?: Parameters<NonNullable<UiWorkspaceFace['startSession']>>[1]): void => {
      startSession.call(face, workspaceId, options);
    }
    : undefined;
  if (next === openSessionFn && nextStart === startSessionFn) return;
  openSessionFn = next;
  startSessionFn = nextStart;
  notify();
}

/** 当前的「切会话」函数;没有能力时 `undefined`。 */
export function getOpenSession(): ((sessionId: string) => void) | undefined {
  return openSessionFn;
}

/**
 * 开一个空白会话、选创造模式，并把 prompt 预填进输入框。
 *
 * 宿主把提示词放进草稿而不是直接发送，用户仍有一次确认的机会；因此返回值只说明
 * 这个部署有没有 `uiWorkspace.startSession`，不说明消息已经发出去。
 * @param prompt - 预填进输入框的提示词。
 * @returns 这个部署有没有 `uiWorkspace.startSession`；没有时调用方应换一条路。
 */
export function startCreatorSession(prompt: string): boolean {
  if (startSessionFn === undefined) return false;
  try {
    startSessionFn(undefined, { prompt, whenDraftExists: 'append', agentPreset: 'cordis' });
    return true;
  } catch {
    return false;
  }
}

/**
 * 收下宿主 `pluginNavigation`；形状不符时当作没有。
 * @param face - `ctx.pluginNavigation`（形状不明）。
 */
export function setPluginNavigation(face: PluginNavigationFace | undefined): void {
  const openList = face?.openList;
  const openBundle = face?.openBundle;
  openPluginListFn = typeof openList === 'function' ? () => { openList.call(face); } : undefined;
  openPluginBundleFn = typeof openBundle === 'function'
    ? (packageName: string): void => { openBundle.call(face, packageName); }
    : undefined;
  notify();
}

/**
 * 打开 Plugins 主列表。
 * @returns 这个部署有没有 `pluginNavigation.openList`。
 */
export function openPluginList(): boolean {
  if (openPluginListFn === undefined) return false;
  try {
    openPluginListFn();
    return true;
  } catch {
    return false;
  }
}

/**
 * 打开某个 bundle 的插件详情页。
 *
 * 宿主没有 `openBundle`（旧版本）时退回主列表：按钮仍然有用，只是落点不同。
 * @param packageName - bundle 的 npm 包名（`ProviderConfigView.plugin`）。
 * @returns 这个部署有没有可用的插件页入口。
 */
export function openPluginBundle(packageName: string): boolean {
  if (openPluginBundleFn !== undefined) {
    try {
      openPluginBundleFn(packageName);
      return true;
    } catch {
      /* 落到主列表 */
    }
  }
  return openPluginList();
}

/** 当前部署能不能打开某个 bundle 的详情页（按钮据此决定画不画）。 */
export function hasPluginBundleNavigation(): boolean {
  return openPluginBundleFn !== undefined;
}

/**
 * 收下宿主 `sidebarRight` 的资源导航面。
 *
 * 只认 `openResource` 一个成员:这一条足够打开文件与目录,而 `openTab` 由壳自己
 * 持有(它要按 kind 打开本插件的 tab)。形状不符时当作没有,不让一个只会抛错的
 * 面把页面卡住。
 * @param face - `ctx.sidebarRight`(形状不明);`undefined` = 服务走了。
 */
export function setSidebarResourceFace(face: unknown): void {
  const open = typeof face === 'object' && face !== null
    ? (face as { openResource?: unknown }).openResource
    : undefined;
  if (typeof open !== 'function') {
    openResourceFn = undefined;
    notify();
    return;
  }
  openResourceFn = (address, options) => {
    // 真实实现是类方法,内部还要用 this。拆成裸函数再调用会让 this 变成 undefined。
    (open as (this: unknown, address: string, options?: SidebarResourceOptions) => void).call(face, address, options);
  };
  notify();
}

/**
 * 在右侧栏打开一个资源地址。
 *
 * 不抛错:调用方是点击处理器,一个宿主异常不该把整页的 React 树带走。失败原因
 * 折成结果,页面据此说「这个宿主打不开」或「这次打开失败了」。
 * @param address - `dsh-resource://file/…` 地址。
 * @param options - 落位参数(目录要显式给 `kind: 'files'`)。
 * @returns 是否打开成功。
 */
export function openSidebarResource(address: string, options?: SidebarResourceOptions): SidebarResourceOpenResult {
  const open = openResourceFn;
  if (open === undefined) return { ok: false, cause: 'unavailable' };
  try {
    open(address, options);
    return { ok: true };
  } catch (error) {
    return { ok: false, cause: 'failed', message: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * 订阅能力面的变化。
 * @param listener - 变化时调用。
 * @returns 退订函数。
 */
export function subscribeNavigation(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
