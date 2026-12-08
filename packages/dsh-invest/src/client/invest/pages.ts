/**
 * 页面栈的注册/栈实现（D-18）。
 *
 * 页面管理归核心：插件 `register` 页面组件、`open` 按 kind 压栈，核心的
 * `PageStackView` 负责整页渲染、header、焦点/滚动与 back。这里只管状态与
 * 注册表——**不碰 DOM、不碰路由**（本次不做 URL）。
 *
 * 注册表复用 `shared/registry.ts`：同 kind 抛错、disposer 做身份检查、
 * listener 逐个隔离；栈的 snapshot 只在变更时换引用（`useSyncExternalStore`）。
 *
 * @module dsh-invest/client/invest/pages
 */

import type { ReactNode } from 'react';
import { createRegistry } from '../../shared/registry.ts';
import type { LocaleId } from '../../shared/locale.ts';
import { describeError } from '../../shared/errors.ts';
import type { PageEntry, PageSeat } from '../../shared/pages.ts';
import type { Translate } from '../i18n.ts';

/** 解析标题/actions 时的环境。 */
export interface PageEnv {
  readonly t: Translate;
  readonly locale?: LocaleId;
  readonly sessionId?: string;
  readonly workspace?: string;
}

/** 页面组件收到的 props。 */
export interface PageRenderProps<P = unknown> {
  readonly params: P;
  /** 退栈顶；页面 header 的返回也调它。 */
  readonly back: () => void;
  readonly t: Translate;
  readonly locale?: LocaleId;
  readonly sessionId?: string;
  readonly workspace?: string;
  /** 入口带的共享元素 id（卡片 → 页面 title 的 Motion `layoutId`）。 */
  readonly sharedId?: string;
}

/** 一个 kind 的页面注册。 */
export interface PageRegistration<P = unknown> {
  /** 页面 kind（`home-card` / `instrument` / `plugin:<id>` ...）。 */
  readonly kind: string;
  /** 标题；`open` 的显式 `title` 优先。 */
  readonly title?: (params: P, env: PageEnv) => string;
  /** 页面本体（整页内容；header 由页面自己画）。 */
  readonly component: (props: PageRenderProps<P>) => ReactNode;
  /** header 右侧动作（可选）。 */
  readonly actions?: (params: P, env: PageEnv) => ReactNode;
  /** 共享元素 layoutId（卡片标题/图标 ↔ 页面 header）；不填则不做共享元素。 */
  readonly sharedId?: (params: P) => string;
  /**
   * 过渡页：栈顶是它时，`open` **替换**它而不是压新页。
   *
   * 搜索/选择这类页面本身不是目的地，选中后由后续动作（打开详情、切图）接管。
   * 替换保持栈深度不变，浏览器历史桥因此不会把「打开详情」记成两次前进。
   */
  readonly transient?: boolean;
}

/** `ctx.invest.pages`。 */
export interface InvestPagesApi {
  register<P>(reg: PageRegistration<P>): () => void;
  /**
   * 压栈；返回 entry id。未知 kind 抛错。
   *
   * 栈顶是过渡页（`transient`）时**替换**它，栈深度不变。
   */
  open<P>(args: { kind: string; params: P; title?: string; sharedId?: string }): string;
  /** 弹栈顶；空栈返回 false。 */
  back(): boolean;
  /** 清栈（离开 workbench / 卸载）。 */
  closeAll(): void;
  top(): PageEntry | undefined;
  stack(): readonly PageEntry[];
  subscribe(listener: () => void): () => void;
  /** 按 kind 取页面注册（渲染时用；注册被撤后返回 undefined）。 */
  registration(kind: string): PageRegistration | undefined;
  /**
   * 声明一个席位在场（`ShellBody` 挂载时调用，返回的 disposer 撤销）。
   *
   * 最后声明的席位是活动席位 —— 两个席位可能同时挂着（左栏面板 + 右栏 tab），
   * 页面只能由其中一个渲染，否则同一页会画两遍、Esc 退两格。挂载时声明即
   * 「这个席位刚被切到」；活动席位撤掉后回到仍在场的最近一个席位。
   */
  retainSeat(seat: PageSeat): () => void;
  /** 直接指定活动席位（宿主请求「在 tab 里展示」这类不是由界面挂载驱动的场合）。 */
  setSeat(seat: PageSeat): void;
  seat(): PageSeat;
  /**
   * 这个席位此刻有没有工作台在挂着（{@link retainSeat} 的在场声明）。
   *
   * 页面栈只在挂着的那一席里渲染，所以「压一页给用户看」之前必须先问这一句：
   * 设置页占着主列时压栈不会有任何东西出现（见 `client/external-link.ts`）。
   */
  hasSeat(seat: PageSeat): boolean;
}

/** `createPages` 的选项。 */
export interface CreatePagesOptions {
  /** 诊断出口（订阅者抛错时）。 */
  readonly warn?: (message: string) => void;
  /** 标题/actions 的解析环境；缺省走 identity 翻译。 */
  readonly env?: () => PageEnv;
}

/**
 * 造一份页面栈。
 * @param options - 见 {@link CreatePagesOptions}。
 * @returns 页面栈服务面。
 */
export function createPages(options: CreatePagesOptions = {}): InvestPagesApi {
  const warn = options.warn ?? (() => { /* 没有诊断出口时静默 */ });
  const registry = createRegistry<PageRegistration<any> & { readonly id: string }>('页面', warn);
  const env = (): PageEnv => options.env?.() ?? { t: (key) => key };
  const listeners = new Set<() => void>();
  let stack: readonly PageEntry[] = [];
  let seat: PageSeat = 'tab';
  let sequence = 0;
  /** 在场席位声明，按挂载顺序排列；末项是活动席位。 */
  const seats: Array<{ readonly id: number; readonly seat: PageSeat }> = [];
  let seatSequence = 0;

  const setSeatIfChanged = (next: PageSeat): void => {
    if (next === seat) return;
    seat = next;
    notify();
  };

  const notify = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        warn(`页面: 订阅者抛错,已隔离(${describeError(error)})`);
      }
    }
  };

  return {
    register(reg) {
      return registry.register({ ...reg, id: reg.kind });
    },
    open(args) {
      const reg = registry.get(args.kind);
      if (reg === undefined) {
        throw new Error(`page kind "${args.kind}" is not registered`);
      }
      const resolved = env();
      const title = args.title ?? reg.title?.(args.params, resolved) ?? args.kind;
      const sharedId = args.sharedId ?? reg.sharedId?.(args.params);
      const entry: PageEntry = {
        id: `page:${++sequence}`,
        kind: args.kind,
        params: args.params,
        title,
        ...(sharedId === undefined ? {} : { sharedId }),
      };
      const top = stack[stack.length - 1];
      const replacesTop = top !== undefined && registry.get(top.kind)?.transient === true;
      stack = replacesTop ? [...stack.slice(0, -1), entry] : [...stack, entry];
      notify();
      return entry.id;
    },
    back() {
      if (stack.length === 0) return false;
      stack = stack.slice(0, -1);
      notify();
      return true;
    },
    closeAll() {
      if (stack.length === 0) return;
      stack = [];
      notify();
    },
    top() {
      return stack[stack.length - 1];
    },
    stack() {
      return stack;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    registration(kind) {
      return registry.get(kind);
    },
    setSeat(next) {
      setSeatIfChanged(next);
    },
    retainSeat(next) {
      const claim = { id: ++seatSequence, seat: next };
      seats.push(claim);
      setSeatIfChanged(next);
      let live = true;
      return () => {
        if (!live) return;
        live = false;
        const index = seats.findIndex((other) => other.id === claim.id);
        if (index < 0) return;
        seats.splice(index, 1);
        // 已被别的席位或显式 setSeat 接管时不要抢回来。
        if (seat !== next) return;
        setSeatIfChanged(seats[seats.length - 1]?.seat ?? 'tab');
      };
    },
    seat() {
      return seat;
    },
    hasSeat(next) {
      return seats.some((claim) => claim.seat === next);
    },
  };
}
