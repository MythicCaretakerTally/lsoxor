// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 打开投资面板时先落哪一页。
 *
 * 优先级：**显式导航** > **这个 agent session 上次那一页**（仍注册着）> **导航
 * 第一项** > `chart`。
 *
 * 为什么不是「永远第一项」：首页是 `order: 0`，但一个天天盯图的人不该每次启动
 * 都被丢回首页。为什么不是「永远上次」：第一次打开没有上次，而首次落点必须是
 * 首页（或没有首页插件时的 chart）。两条合起来才同时满足「首开见首页」和
 * 「之后回到我在看的那页」。
 *
 * **记忆按 agent session 分片**。壳是页面级单例，切换会话时它原地复用；一份全局
 * 记录会把工作区 A 的会话 a 停的页面（例如策略页里某条执行会话）恢复进工作区 B
 * 的会话 b —— 工作区根换了，A 的执行会话文件在 B 里找不到。所以：
 *  · 会话 id 晚到时补落一次该会话的记录；
 *  · 会话从 a 换成 b 时，先把当前页记回 a，再按 b 自己的记录落点；b 没记录就回
 *    导航第一项，**不**沿用 a 的页面；
 *  · 会话 id 到来前宿主/用户已经显式切过页的，尊重那一页，只把它记到新会话名下。
 *
 * 子插件页（自选/首页）的客户端入口比核心晚挂：落点那一刻导航表里往往只有
 * core 的 chart。所以「上次那页还没注册」不能被当成「它没了」—— 先按第一项
 * 显示，等它回来再补落，期间也不写默认页覆盖记录。
 *
 * `chart` 同时是壳的初始值（`ui.ensure` 的旧语义）与「还没落点」的标记：
 * 一旦壳路径不是 `chart`，说明别的入口（宿主导航、页面自己）已经决定了落点，
 * 这里就不再抢。
 *
 * @module dsh-invest/client/landing
 */

import { readLastPath, writeLastPath } from './path-storage.ts';
import { getSessionId, subscribeSessionId } from './session.ts';

/** 落点需要的壳面。 */
export interface LandingShell {
  getSnapshot(): { path: string };
  setPath(path: string): void;
  subscribe(listener: () => void): () => void;
}

/** 落点需要的导航面。 */
export interface LandingNav {
  list(): readonly { id: string; order?: number }[];
  has(id: string): boolean;
  subscribe(listener: () => void): () => void;
}

/**
 * 落点需要的会话面。
 *
 * 回调必须在 React 渲染期之外执行：`InvestTab` 在渲染期写会话 id，而落点会改壳的
 * 路径 store（再触发 `useSyncExternalStore`）。生产默认实现因此把回调推迟一拍。
 */
export interface LandingSession {
  current(): string | undefined;
  subscribe(listener: () => void): () => void;
}

/** 落点需要的存储面（测试注入）。 */
export interface LandingStorage {
  /** 读某个会话的路径；`undefined` 表示会话还不知道。 */
  read(sessionId: string | undefined): string | undefined;
  /** 写某个会话的路径；`undefined` 表示会话还不知道。 */
  write(sessionId: string | undefined, path: string): void;
}

/** 壳的初始路径；等于它表示「还没人决定过落点」。 */
const INITIAL_PATH = 'chart';

/** 非空字符串收窄。 */
function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/**
 * 生产会话面：读模块级持有者，变化推迟到渲染之后。
 * @returns 会话面。
 */
function browserSession(): LandingSession {
  return {
    current: () => nonEmpty(getSessionId()),
    subscribe(listener) {
      return subscribeSessionId(() => {
        // React 可能在渲染期写会话 id；这一拍之后再改壳的路径 store。
        queueMicrotask(listener);
      });
    },
  };
}

/**
 * 装上默认落点与「按 agent session 记住上次路径」。
 * @param deps - 壳、导航表、会话面与可注入的存储。
 * @returns 幂等 disposer；取消订阅。
 */
export function adoptLandingPath(deps: {
  readonly shell: LandingShell;
  readonly nav: LandingNav;
  readonly storage?: LandingStorage;
  readonly session?: LandingSession;
}): () => void {
  const { shell, nav } = deps;
  const session = deps.session ?? browserSession();
  const storage: LandingStorage = deps.storage ?? {
    read: (sessionId) => readLastPath(sessionId),
    write: (sessionId, path) => writeLastPath(path, sessionId),
  };
  let activeSession = nonEmpty(session.current());
  let landed = false;
  /** 本页挂载后的第一次落点；只有这一次接受「别的入口已经切过页」。 */
  let firstLanding = true;
  let disposed = false;
  /** 这次落点是不是「没有存过路径，拿了第一项」。只有这种情况允许被更靠前的新页面替换。 */
  let chosenByDefault = false;
  /** 用户/宿主自己切过页之后，任何自动落点都停止（切会话时重置）。 */
  let userNavigated = false;
  /** 刚刚由这里写入、正在等壳回调的路径。 */
  let expected: string | undefined;
  /** 存过、但还没注册的页面（子插件入口可能晚于落点到达）。 */
  let pending: string | undefined;
  let storageRead = false;

  /** 读一次当前会话的记录；记录里的页面可能还没注册，先记在 `pending` 里等它。 */
  const readStored = (): void => {
    if (storageRead) return;
    storageRead = true;
    try {
      pending = storage.read(activeSession);
    } catch {
      pending = undefined;
    }
  };

  /** 把当前路径写回当前会话的记录；只在落点之后、未 dispose、记录还没有着落时生效。 */
  const persist = (): void => {
    if (!landed || disposed || pending !== undefined) return;
    storage.write(activeSession, shell.getSnapshot().path);
  };

  /** 按 `order` 取某一项；没写 order 的按 0（与导航组排序同一条约定）。 */
  const orderOf = (id: string): number => nav.list().find((entry) => entry.id === id)?.order ?? 0;

  /**
   * 切过去并记下「这一跳是自己干的」，免得被当成用户导航。
   *
   * 目标就是当前路径时不要写 `expected`：`setPath` 是 no-op、壳不会回调，
   * 留着它会吞掉之后那次真正回到同名的用户导航。
   */
  const adopt = (id: string): void => {
    if (shell.getSnapshot().path === id) return;
    expected = id;
    shell.setPath(id);
  };

  /** 尝试落点；首页可能比壳晚注册，所以每次导航表变化都试一次。 */
  const land = (): void => {
    if (disposed) return;
    const list = nav.list();
    if (!landed) {
      if (firstLanding && shell.getSnapshot().path !== INITIAL_PATH) {
        // 别的入口已经切过页：尊重它，并开始记住后续变化。
        firstLanding = false;
        landed = true;
        userNavigated = true;
        return;
      }
      firstLanding = false;
      readStored();
      if (pending !== undefined && nav.has(pending)) {
        const target = pending;
        pending = undefined;
        landed = true;
        adopt(target);
        return;
      }
      if (list[0] === undefined) return;
      landed = true;
      chosenByDefault = true;
      adopt(list[0].id);
      return;
    }
    /*
     * 已经落过点。存过的页面晚到就补落；它还没到时先让「更靠前的第一项」
     * （典型：首页以 order 0 晚注册）顶一会儿，但它回来之后仍然优先。
     */
    if (userNavigated) return;
    if (pending !== undefined && nav.has(pending)) {
      const target = pending;
      pending = undefined;
      chosenByDefault = false;
      adopt(target);
      return;
    }
    if (!chosenByDefault) return;
    const first = list[0];
    if (first === undefined || first.id === shell.getSnapshot().path) return;
    if ((first.order ?? 0) >= orderOf(shell.getSnapshot().path)) return;
    adopt(first.id);
  };

  /**
   * 会话 id 变了：把旧会话的页面记回去，再按新会话自己的记录落点。
   *
   * 这件事必须做，因为壳是页面级单例：切会话不会重建壳，不主动换路就会一直停在
   * 上一个会话的页面上。
   */
  const switchSession = (): void => {
    if (disposed) return;
    const next = nonEmpty(session.current());
    if (next === activeSession) return;
    const previous = activeSession;
    const explicit = userNavigated;
    /*
     * 离开前先记回旧会话。存过但还没注册的页面不能拿屏幕上的默认页覆盖 ——
     * 那会把用户记住的页面永久抹掉。
     */
    if (landed && pending === undefined) {
      try {
        storage.write(previous, shell.getSnapshot().path);
      } catch {
        // 存储不可用只是记不住；换会话照常。
      }
    }
    activeSession = next;
    storageRead = false;
    pending = undefined;
    expected = undefined;
    chosenByDefault = false;
    userNavigated = false;
    landed = false;
    if (next === undefined) {
      /*
       * 会话没了（旧宿主/壳在没会话的席位重挂）：保留眼前的页面，只把之后的
       * 导航记进兜底键，不要因此跳回首页。
       */
      storageRead = true;
      landed = true;
      return;
    }
    if (previous === undefined && explicit) {
      /*
       * 第一次拿到会话 id 之前，宿主 `ui.ensure` / 用户已经显式决定了落点：
       * 尊重那一页，并把它记到新会话名下（而不是用新会话的旧记录盖掉）。
       */
      storageRead = true;
      landed = true;
      persist();
      return;
    }
    land();
    /*
     * 目标页可能**已经**是当前路径（两个会话停在同一页）：`adopt` 不会改壳、
     * 也就没有壳回调来落盘，这里补写新会话的第一条记录。`pending` 仍挡着
     * 「存过的页面还没注册」那条路，不会拿默认页覆盖。
     */
    persist();
  };

  const offShell = shell.subscribe(() => {
    const current = shell.getSnapshot().path;
    if (expected !== undefined && current === expected) {
      expected = undefined;
    } else if (landed) {
      userNavigated = true;
      pending = undefined;
    }
    persist();
  });
  const offNav = nav.subscribe(land);
  const offSession = session.subscribe(switchSession);
  land();

  return () => {
    disposed = true;
    offSession();
    offNav();
    offShell();
  };
}
