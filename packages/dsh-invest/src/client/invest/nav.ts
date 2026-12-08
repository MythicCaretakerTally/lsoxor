// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 一级页面（导航组）的注册面。
 *
 * ## 形状来自宿主，而不是另发明一套
 *
 * DSH 宿主的左上角面板组是 `sidebar.panellist`：一个 **list**
 * 席位，每个条目是一个 `{ id, label, order }` 的面板启动器，点击时
 * `selectPanel(id)` 把 `main` 这个 keyed 席位切成对应页面
 * （`SidebarRoot.tsx` 的 `PanelRow`）。
 * 插件只往列表里加一项，不拥有侧栏、不重画按钮。
 *
 * 这里沿用那份**契约的形状**：
 *  · 列表（注册顺序 + `order` 升序，平手保持注册顺序）；
 *  · 条目自带 id / 标题 / 图标 / 页面组件；
 *  · 点击只做一件事：让宿主把当前页面切成这一项。
 *
 * 不沿用的部分：宿主由 DSH 提供，而本插件的「页面宿主」是它自己的右侧栏 tab
 * —— 所以切页是切 tab 内的页面，不再开第二个 tab（`show` 交给页面壳）。
 *
 * @module dsh-invest/client/invest/nav
 */

import type { ReactNode } from 'react';
import type { LocaleId } from '../../shared/locale.ts';
import type { PageSeat } from '../../shared/pages.ts';
import { describeError } from '../../shared/errors.ts';
import { createRegistry } from '../../shared/registry.ts';
import type { Translate } from '../i18n.ts';
import type { RenderSlot } from '../types.ts';
import type { NavGeometry } from './nav-geometry.ts';

/** 导航按钮浮层拿到的能力。 */
export interface InvestNavPopoverProps {
  /** 界面装饰词的翻译函数（与导航条同一门语言）。 */
  readonly t: Translate;
  /** 这一项是不是当前页。 */
  readonly active: boolean;
  /** 关闭浮层。 */
  readonly close: () => void;
  /** 切到这一项页面（不展开浮层）。 */
  readonly navigate: () => void;
  /** 本页所属会话（与页面组件的同名入参一致；宿主没给时缺席）。 */
  readonly sessionId?: string;
  /** 本页所属工作区（与页面组件的同名入参一致；宿主没给时缺席）。 */
  readonly workspace?: string;
}

/** 一个一级页面在渲染时拿到的环境。页面组件是零全局假设的。 */
export interface InvestNavPageProps {
  /** 界面装饰词的翻译函数（与 tab 正文同一门语言）。 */
  readonly t: Translate;
  /** DSH 当前语言；需要本地化日期/数字时用它，不要读 navigator。 */
  readonly locale?: LocaleId;
  /** 本页所属会话（宿主没给时缺席）。 */
  readonly sessionId?: string;
  /** 本页所属工作区的绝对路径（宿主没给时缺席）。 */
  readonly workspace?: string;
  /** 宿主 renderSlot；页面里的卡片等子席位用它渲染。 */
  readonly renderSlot?: RenderSlot;
  /**
   * 本页画在哪个席位：右侧栏 tab 还是左栏全局面板。
   *
   * 页面栈（D-18）两个席位都承载（活动席位渲染），所以压栈不需要按它分流；
   * 留着给需要区分入口的插件用。缺席按 `tab` 看待（旧宿主没有这个概念）。
   */
  readonly seat?: PageSeat;
  /**
   * 一级导航条当前压住页面的哪条边、多大（浮层，不占布局空间）。
   *
   * 宽档自动收起时 `inset.left` 是 0：导航只在指针到左缘时滑出，页面不必留
   * 左边距。页面可以据此自己加 padding，或让画布直接铺到导航条底下 —— 决定权
   * 在页面。
   * 同一份值也写成继承的 CSS 自定义属性（`--dsh-invest-nav-inset-*`、
   * `--dsh-invest-nav-width/height`），样式表不依赖 JS 也能读到。
   * 没有导航条（精简部署/固定页面）时它缺席。
   */
  readonly navGeometry?: NavGeometry;
}

/**
 * 导航组里的一项。
 *
 * `id` 同时是**页面路径**：壳的 `snapshot.path`、`ui.ensure` 的 `path`、宿主恢复
 * 时看到的名字都是它。所以它必须稳定、可读、全小写（`chart` / `watchlist` /
 * `strategy`），不能拿展示名当 id。
 */
export interface InvestNavEntry {
  /** 稳定的页面 id（也是路径）。 */
  readonly id: string;
  /** 按钮文字。写成 thunk 才会跟随语言。 */
  readonly title: string | (() => string);
  /** 排序；升序。平手保持注册顺序（与宿主的 panellist 同一条）。 */
  readonly order?: number;
  /**
   * 一句话说明。自定义导航弹窗里的卡片显示它；导航按钮本身不显示。
   * 写成 thunk 才会跟随语言。
   */
  readonly description?: string | (() => string);
  /**
   * 图标工厂。按 18px 设计，宿主给什么尺寸就用什么尺寸。
   *
   * `selected` 表示这一项是不是当前页。实现自己决定选中时返回哪个图标：
   * 通常是另一枚**实心**图标，而不是给 outline 图标打开 fill。
   */
  readonly icon?: (size: number, selected: boolean) => ReactNode;
  /**
   * 切走时保留这一页（保活）。
   *
   * 只给**自己会暂停**的页面开:页面在 `active === false` 时必须停掉定时器、
   * 订阅与重活,否则隐藏页会一直吃 CPU。缺省 false（切走即卸载）。
   */
  readonly keepAlive?: boolean;
  /** 页面本体。切到这一项时由页面壳渲染。 */
  readonly component: (props: InvestNavPageProps) => ReactNode;
  /**
   * 悬停在按钮上、或当前项再次被点击时展开的浮层。
   *
   * 浮层由导航条定位（跟随竖栏/底部横栏换档、跟随滚动与容器尺寸），内容自己
   * 只需要画列表并调用 `close` / `navigate`。缺席时按钮保持普通切页行为。
   */
  readonly popover?: (props: InvestNavPopoverProps) => ReactNode;
}

/**
 * 页面壳（核心）为导航组提供的能力。
 *
 * 子插件**不**直接持有它：它们只 `register` / `show`，页面怎么落到壳里由核心接线。
 */
export interface InvestNavHost {
  /** 让壳把某个 id 的页面登记进路径表。 */
  setPage(id: string, component: InvestNavEntry['component']): void;
  /** 切到某个 id：更新当前路径并保证本插件的 tab 在前台。 */
  activate(id: string): void;
}

/** `ctx.invest.nav`。 */
export interface InvestNavRegistry {
  /**
   * 注册一个一级页面。
   * @param entry - 页面条目。
   * @returns 幂等 disposer（只撤自己那一项）。
   */
  register(entry: InvestNavEntry): () => void;
  /** 按 id 取。 */
  get(id: string): InvestNavEntry | undefined;
  /** 全部条目，按 `order` 升序；同一份快照在两次变更之间返回同一个数组。 */
  list(): readonly InvestNavEntry[];
  /** 订阅注册表变化。 */
  subscribe(listener: () => void): () => void;
  /** 这个 id 有没有注册过。 */
  has(id: string): boolean;
  /**
   * 切到某个页面（供子插件的命令/快捷键等非 React 入口用）。
   * @param id - 已注册的页面 id。
   * @returns 是否真的切了；没有页面壳或没有这一项时为 `false`。
   */
  show(id: string): boolean;
  /**
   * 接上页面壳。核心在 `apply` 里调用一次；接上时会把**已经注册**的页面补登记。
   * @param host - 页面壳能力。
   * @returns 撤销接线的 disposer。
   */
  attachHost(host: InvestNavHost): () => void;
}

/** 默认的诊断出口（导航组自己不该因为没有 warn 就静默）。 */
function quiet(): void {
  /* 没有诊断出口时什么都不做 */
}

/**
 * 造一个导航组注册表。
 * @param warn - 诊断出口（订阅者抛错、页面登记失败时用）。
 * @returns 注册表。
 */
export function createInvestNav(warn: (message: string) => void = quiet): InvestNavRegistry {
  const entries = createRegistry<InvestNavEntry>('一级页面', warn);
  let cached: readonly InvestNavEntry[] | undefined;
  let host: InvestNavHost | undefined;

  /*
   * 先挂失效器再挂别人的订阅：`list()` 的缓存必须在任何 UI 读到新快照之前作废。
   * 注册表本身按注册顺序通知，失效器是最早的那个订阅者。
   */
  entries.subscribe(() => { cached = undefined; });

  const list = (): readonly InvestNavEntry[] => {
    if (cached !== undefined) return cached;
    // JS 的 sort 稳定：order 相同的两项保留注册顺序（宿主 panellist 的约定）。
    cached = [...entries.list()].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    return cached;
  };

  return {
    register(entry) {
      const dispose = entries.register(entry);
      // 先登记页面再返回，保证「注册完成」之后 `shell.navigate(id)` 一定能命中。
      host?.setPage(entry.id, entry.component);
      return dispose;
    },
    get: (id) => entries.get(id),
    list,
    subscribe: (listener) => entries.subscribe(listener),
    has: (id) => entries.get(id) !== undefined,
    show(id) {
      if (entries.get(id) === undefined) return false;
      if (host === undefined) return false;
      try {
        host.activate(id);
        return true;
      } catch (error) {
        warn(`导航组: 切到 ${id} 失败(${describeError(error)})`);
        return false;
      }
    },
    attachHost(next) {
      host = next;
      for (const entry of list()) {
        try {
          next.setPage(entry.id, entry.component);
        } catch (error) {
          warn(`导航组: 登记页面 ${entry.id} 失败(${describeError(error)})`);
        }
      }
      return () => {
        if (host === next) host = undefined;
      };
    },
  };
}
