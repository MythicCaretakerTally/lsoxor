// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 发现页卡片的**纯类型**面 —— 宿主注册面与卡片组件 props 共用的形状。
 *
 * 这里不 value-import 核心:宿主半、浏览器半与下游插件都只 `import type` 这一份,
 * 谁都不会因为「引用了首页的卡片类型」而把整份实现打进自己的产物。React 只以
 * type import 出现(组件槽需要 `ComponentType`/`ReactNode`),编译后不留运行期依赖。
 * `LocalizedText` / `DatasetInfo` 直接取核心的导出,避免出现第二份双语文本或
 * dataset 投影的形状。
 *
 * @module dsh-invest-home/shared/cards
 */

import type { LocalizedText } from 'dsh-invest';
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots';
import type { HomeBoard } from './boards.ts';

/** 布局里的一行。数组顺序就是显示顺序 —— 不在行里再存一份 order。 */
export interface LayoutRow {
  /** 语义槽位；同 local 的多个插件卡片共用一行。 */
  readonly local: string;
  /** 选中的完整卡 id；缺省按 seed.provider / default / priority 解析。 */
  readonly selected?: string;
  /** 是否渲染。禁用只是不画,行与顺序都留着,管理弹窗里还能重新打开。 */
  readonly enabled: boolean;
  /** 列跨度;窄容器由 CSS 统一压成 1 列。 */
  readonly span: 1 | 2;
}

/** 卡片声明要订阅的 dataset。 */
export interface HomeCardDatasetRef {
  /** 兜底 dataset 的 `DatasetProvider` id。 */
  readonly id: string;
  /** 首选场景 id;在册且有候选时优先于 `id`。 */
  readonly scene?: string;
  /** 参数原样交给 dataset 面;缺省由 provider 决定。 */
  readonly params?: Readonly<Record<string, unknown>>;
  /** 场景参数覆盖;场景与 dataset 参数不同时用。 */
  readonly sceneParams?: Readonly<Record<string, unknown>>;
}

/** 宿主解析后的实际订阅身份。 */
export interface HomeCardResolved {
  /** 场景 id 或 dataset id。 */
  readonly id: string;
  readonly params?: Readonly<Record<string, unknown>>;
  readonly via: 'scene' | 'dataset';
}

/** 卡片标题/整卡点击的目标。没有 target 表示这张卡没有可打开的详情。 */
export type HomeCardTarget =
  | { readonly kind: 'detail' }
  | {
    readonly kind: 'instrument';
    /** 源侧 ticker；身份由 venue/ticker/market 直接给。 */
    readonly ticker: string;
    readonly venue?: string;
    readonly market?: string;
    readonly template?: string;
    /** 调用方已知的显示名（板块这类没有目录的标的靠它进 header）。 */
    readonly name?: string;
  }
  | { readonly kind: 'page'; readonly pageId: string }
  /**
   * 压进核心的**页面栈**（不是一级导航页）。
   *
   * 热榜的「整页榜单」就是这一种：kind 由注册这张卡的插件自己 `pages.register`。
   */
  | {
    readonly kind: 'stack';
    readonly pageKind: string;
    readonly params?: unknown;
    /** 页面 header 的标题；thunk 跟随语言。 */
    readonly title?: string | (() => string);
  };

/**
 * 期望目录里的一条。
 *
 * seed 不是卡片实现:它只让默认布局开箱就有 10 个位置,并在数据源插件没装时给出
 * 占位文案与「需要装哪个插件」。`provider` 是期望的插件 id,不是注册方。
 */
export interface HomeCardSeed {
  /** 语义槽位；完整卡 id 由插件注册时自动拼。 */
  readonly local: string;
  /** 这张卡属于哪个面;缺省发现页。 */
  readonly board?: HomeBoard;
  readonly name: LocalizedText;
  readonly description: LocalizedText;
  /** 来源标注(例如「同花顺」);缺省不画。 */
  readonly source?: LocalizedText;
  /** 默认布局里的位置(1 基);数组顺序是目录顺序,这个数字给外部工具读。 */
  readonly defaultOrder: number;
  /** 默认列跨度。 */
  readonly defaultSpan: 1 | 2;
  /** 所需 dataset;`eastmoney:data-center` 这类静态入口没有。 */
  readonly dataset?: HomeCardDatasetRef;
  /**
   * 卡片的**归属插件**(注册并画这张卡的那一个)。
   *
   * 缺省是首页自己。收归之后「谁画卡」与「谁供数据」是两件事：`provider` 说数据,
   * 这里说卡片;占位文案与默认 variant 都按这两个字段分别取。
   */
  readonly owner?: string;
  /** 期望供数的**完整插件名**（例如 `dsh-invest-provider-eastmoney`）。 */
  readonly provider: string;
}

/** 插件在宿主侧注册的卡片元数据。 */
export interface HomeCardRegistration {
  /** 语义槽位；完整卡 id 由核心用插件名自动拼。 */
  readonly local: string;
  /** 这张卡属于哪个面;缺省发现页。 */
  readonly board?: HomeBoard;
  /** 标题；缺省沿用 seed 的文案（有 seed 的卡不必再抄一份）。 */
  readonly name?: LocalizedText;
  /** 一句话说明；缺省沿用 seed 的文案。 */
  readonly description?: LocalizedText;
  /** 来源标注(例如「同花顺」);缺省不画。 */
  readonly source?: LocalizedText;
  /** 菜单里区分多个 variant 的显示名;缺省显示完整插件名。 */
  readonly ownerLabel?: LocalizedText;
  /** 覆盖 seed 的默认顺序;新 local 缺省按注册顺序追加。 */
  readonly defaultOrder?: number;
  /** 覆盖 seed 的默认跨度;缺省 1。 */
  readonly defaultSpan?: 1 | 2;
  /** 声明后,dataset 未注册时这张卡不可用(`dataset-missing`)。 */
  readonly dataset?: HomeCardDatasetRef;
  readonly target?: HomeCardTarget;
  /** 同 local 的默认选择权重；越大越优先。 */
  readonly priority?: number;
  /** 同 local 的默认 variant；同一 local 最多一个。 */
  readonly default?: boolean;
}

/** 一个已解析 owner 的注册项（宿主内部用）。 */
export interface HomeCardEntry extends HomeCardRegistration {
  readonly id: string;
  readonly owner: string;
}

/** 同 local 的一个可选 variant，给切换菜单用。 */
export interface HomeCardVariant {
  /** 完整卡 id。 */
  readonly id: string;
  readonly owner: string;
  readonly ownerLabel: LocalizedText;
  readonly name: LocalizedText;
  readonly available: boolean;
}

/** 卡片不可用的原因。可用时该字段不出现。 */
export type HomeCardUnavailableReason = 'no-provider' | 'dataset-missing';

/**
 * 布局行 × 目录 × 可用性的 joined 视图。
 *
 * `enabled` / `position` / `span` 来自当前布局行;`available` / `reason` / `provider`
 * 每次读取时现算 —— 不落库,所以插件卸载后占位立即可见。
 */
export interface HomeCardView extends HomeCardRegistration {
  /** 标题（注册或 seed 一定给了来源）。 */
  readonly name: LocalizedText;
  readonly description: LocalizedText;
  /** 选中的完整卡 id。 */
  readonly id: string;
  /** 语义槽位。 */
  readonly local: string;
  /** 同 local 的全部 variant（含不可用）。 */
  readonly variants: readonly HomeCardVariant[];
  readonly available: boolean;
  readonly reason?: HomeCardUnavailableReason;
  /** 期望提供方(来自 seed);注册新 id 时没有这份元数据。 */
  readonly provider?: string;
  /** 宿主解析出的实际订阅身份;不可用时缺席。 */
  readonly resolved?: HomeCardResolved;
  /**
   * 这张卡的 dataset **有效刷新间隔**(毫秒,核心已取过 5s 地板)。
   *
   * 宿主按当前 dataset 注册表现算,只在可用且声明了 dataset 时出现。客户端据它推导
   * 旧值阈值(3×,地板 15s):轮询 60s 的数据集不该在 15s 就被标成「过期」—— 那会让
   * 每分钟有 45 秒把刚取到的数据说成旧的。
   */
  readonly minIntervalMs?: number;
  readonly enabled: boolean;
  /** 0 基的布局位置(数组下标,未知 id 也占位)。 */
  readonly position: number;
  readonly span: 1 | 2;
}

/**
 * 容器替卡片订阅好、交给卡片渲染的数据视图。
 *
 * `static` 是「这张卡没有 dataset」;`error.retry()` 走同一条 dataset key,不新开订阅。
 */
export type HomeCardData =
  | { readonly status: 'static' }
  | { readonly status: 'loading' }
  | {
    readonly status: 'ready';
    readonly value: unknown;
    readonly asOf: number;
    /** 这份值不再新鲜(断线/超时/过期)。 */
    readonly stale?: true;
    /**
     * 这份值来自宿主 SQLite 快照,不是本次订阅的推送。
     *
     * 与 `stale` 分开:缓存刚写回时 `stale` 可能还没到阈值,但界面仍要说明「这是
     * 上次看到的」;第一帧推送到达后两个字段一起消失。
     */
    readonly cached?: true;
    /** 实际供数的 dataset id(场景选择层写入)。 */
    readonly source?: string;
    /** 发生了现场回退(场景选择层写入)。 */
    readonly degraded?: true;
  }
  | { readonly status: 'empty' }
  | { readonly status: 'error'; readonly code: string; readonly message: string; readonly retry: () => void };

/**
 * 首页打开标的的结构化目标。
 *
 * `ticker` 必填；身份由 `venue/ticker/market` 直接给。
 */
export interface HomeOpenTarget {
  readonly venue?: string;
  readonly ticker: string;
  readonly market?: string;
}

/** 卡片组件 props。外框(标题/点击/状态点/拖拽把手)归容器,组件只画 body。 */
export interface HomeCardProps extends GlobalStandardProps {
  /** 完整卡 id（布局/详情查找用）。 */
  readonly id: string;
  /** 语义槽位（组件做本地分派时用，不解析 id）。 */
  readonly local?: string;
  readonly locale?: string;
  readonly sessionId?: string;
  readonly workspace?: string;
  /** 发现 tab 是否活跃;不活跃时容器不应继续 demand 数据。 */
  readonly active: boolean;
  readonly card: HomeCardView;
  readonly data: HomeCardData;
  open(): void;
  /** 第三段 `name` 只是 header 的显示名：没有目录/简况的标的按它显示，不给就露裸代码。 */
  openInstrument(target: HomeOpenTarget, template?: string, name?: string): void;
  openPage(pageId: string): void;
}
