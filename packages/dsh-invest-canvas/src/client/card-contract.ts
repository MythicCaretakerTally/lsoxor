// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 画布的**卡片契约**:下游插件只 `import type` 这一份,不 value-import 本包。
 *
 * ## 两个扩展点
 *
 * 1. **卡片类型** —— 注册到 `dsh-invest-canvas.types` 席位。组件的 `id` 就是文档里的
 *    `card.type`;描述符挂在组件的 `.cardType` 上(宿主的 list 席位只保留
 *    `key/id/order/label/priority`,其余字段会在注册时被丢掉,与首页榜单同一条)。
 *    同一个类型 id 可以注册多份(下游覆盖内置),**priority 最小者生效**。
 * 2. **agent 自定义卡** —— 内置类型 `agent` 的正文由 `dsh-invest-canvas.agents` 里
 *    `id === card.config.renderer` 的组件渲染。它存在的意义是证明「下游可以给任意
 *    渲染」:类型注册表管形状,渲染器注册表管一张卡的具体内容。
 *
 * ## 卡片能拿到什么
 *
 * 数据只经 {@link CanvasCardDataPort} 进来(页面已经替它解析好场景、订阅好 dataset),
 * 卡片**不**自己打 HTTP、不自己选 provider。编辑能力在 {@link CanvasCardEditor} 里;
 * 只读场景(窄屏全屏、未登录工作区)不传 `edit`,卡片据此禁用输入。
 *
 * @module dsh-invest-canvas/client/card-contract
 */

import type { ComponentType } from 'react';
import type { LocalizedText } from 'dsh-invest';
import type { CanvasCard, CanvasSubscription } from '../shared/canvas.ts';

/** 语言函数;与核心同一套 `{name}` 占位符。 */
export type Translate = (key: string, params?: Readonly<Record<string, string | number>>) => string;

/** 解析后的订阅身份。 */
export interface CanvasResolvedSubscription {
  readonly id: string;
  readonly params?: Readonly<Record<string, unknown>>;
  readonly via: 'scene' | 'dataset';
}

/** 一张卡的数据状态。`idle` = 这张卡没有订阅。 */
export type CanvasCardData =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | {
    readonly status: 'ready';
    readonly value: unknown;
    readonly asOf: number;
    readonly stale?: true;
    readonly source?: string;
  }
  | { readonly status: 'empty' }
  | { readonly status: 'error'; readonly code: string; readonly message: string; readonly retry: () => void };

export type CanvasSparkInterval = '1m' | '5m' | '15m' | '30m' | '1h' | '1d';

/** 运行期只保留核心认识的走势周期。 */
export function canvasSparkIntervalOf(value: unknown): CanvasSparkInterval | undefined {
  return value === '1m' || value === '5m' || value === '15m' || value === '30m'
    || value === '1h' || value === '1d'
    ? value
    : undefined;
}

/** 一条报价(只列卡片用得到的字段)。 */
export interface CanvasQuote {
  /** 对齐键(`instrumentRefKey`),与订阅行同规则。 */
  readonly key: string;
  /** 源侧 ticker;展示兜底用。 */
  readonly ticker?: string;
  readonly code?: string;
  readonly name?: string;
  readonly price: number;
  readonly prevClose?: number;
  readonly pct: number;
  readonly chg: number;
  readonly spark?: readonly number[];
  readonly sparkInterval?: CanvasSparkInterval;
}

/** 报价订阅的处理器。 */
export interface CanvasQuoteHandlers {
  onQuotes(quotes: readonly CanvasQuote[]): void;
  onError?(code: string, message: string): void;
  onStatus?(status: string): void;
}

/** 卡片的数据端口。场景解析已经由页面完成。 */
export interface CanvasCardDataPort {
  /**
   * 订阅一份 dataset 或场景。
   * @param id - 实际订阅的 id(场景 id 或 dataset id)。
   * @param params - 参数。
   * @param onData - 每帧。
   * @param onError - 拒绝/上游失败。
   * @param onStatus - 连接状态。
   * @param via - `resolved.via`;场景必须显式声明,缺省按 dataset。
   * @returns 退订。
   */
  subscribe(
    id: string,
    params: Readonly<Record<string, unknown>> | undefined,
    onData: (value: unknown, meta: { readonly asOf: number; readonly stale?: boolean; readonly source?: string }) => void,
    onError?: (code: string, message: string) => void,
    onStatus?: (status: string) => void,
    via?: 'dataset' | 'scene',
  ): () => void;
  /** 让宿主重读一次;没有活跃订阅时无操作。 */
  refresh(id: string, params?: Readonly<Record<string, unknown>>, via?: 'dataset' | 'scene'): void;
  /**
   * 订阅一批标的的报价;`undefined` = 这个部署没有报价面。
   *
   * 自选/K 线卡用它:自选是**用户数据**而不是 provider 的 dataset,走核心的报价面
   * 才不会把某一家数据源写死。
   * @param targets - 结构化标的(venue/ticker/market)。
   * @param handlers - 帧/错误/状态。
   * @returns 退订函数;`undefined` = 这个部署没有报价面。
   */
  quotes(targets: readonly CanvasOpenTarget[], handlers: CanvasQuoteHandlers): (() => void) | undefined;
}

/** 卡片可用的编辑能力;只读场景整个缺席。 */
export interface CanvasCardEditor {
  /** 合并配置;`undefined` 的键不写。 */
  setConfig(patch: Readonly<Record<string, unknown>>): void;
  /** 换订阅;`null` = 取消。 */
  setSubscription(subscription: CanvasSubscription | null): void;
}

/** 卡片渲染时拿到的环境。 */
export interface CanvasCardProps {
  /** 文档里的那一张卡(坐标/尺寸由外框管,正文不用管)。 */
  readonly card: CanvasCard;
  /** 当前语言 id;不要在卡片里读 navigator。 */
  readonly locale?: string;
  /** 页面可见且卡片启用;不活跃时卡片应当停掉轮询/订阅。 */
  readonly active: boolean;
  readonly sessionId?: string;
  readonly workspace?: string;
  /** 页面解析出的订阅;`undefined` = 这张卡没有声明订阅,或场景/dataset 不可用。 */
  readonly resolved?: CanvasResolvedSubscription;
  /** 声明了订阅但宿主解析不到(`resolved` 为 undefined 时才可能为 true)。 */
  readonly unresolved?: true;
  /** 数据端口。 */
  readonly data: CanvasCardDataPort;
  /** 编辑能力;只读场景缺席。 */
  readonly edit?: CanvasCardEditor;
  /** 宿主语言的翻译函数(内置卡片用;下游可忽略)。 */
  readonly t: Translate;
  openInstrument(target: CanvasOpenTarget, template?: string, name?: string): boolean;
  openPage(pageId: string): boolean;
}

/**
 * 卡片打开标的的结构化目标。
 *
 * 配置里存的就是它；展示、报价与打开详情都直接读这三个字段，不再从串里反解。
 * 核心的 `InstrumentOpenTarget` 与它同形，可以直接交给 `openInstrument`。
 */
export interface CanvasOpenTarget {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
}

/**
 * K 线卡的配置。
 *
 * `target` 是结构化标的；用户手输的 `VENUE[:MARKET]:TICKER` 只活在编辑框的草稿
 * 里，按「应用」时由 `cards/target.ts` 的边界函数解析一次。旧文档里的
 * `instrumentId` 字段不再被读取 —— 缺 `target` 的卡片显示为未设置。
 */
export interface CanvasKlineCardConfig {
  readonly target?: CanvasOpenTarget;
  readonly timeframe: string;
}

/** 卡片类型的描述符(挂在组件上)。 */
export interface CanvasCardTypeDescriptor {
  /** 类型名(双语)。 */
  readonly label: LocalizedText;
  /** 一句话说明;卡片菜单里显示。 */
  readonly description?: LocalizedText;
  /** 在「加卡」菜单里的顺序;升序。 */
  readonly order?: number;
  /** 同一类型 id 多份注册时,最小者生效。 */
  readonly priority?: number;
  /** 这个类型要求的最小尺寸;宿主会再按全局下限夹一次。 */
  readonly minWidth?: number;
  readonly minHeight?: number;
  readonly defaultWidth?: number;
  readonly defaultHeight?: number;
  /** 新建一张卡时的初始配置与订阅。 */
  readonly create?: () => {
    readonly config?: Readonly<Record<string, unknown>>;
    readonly subscription?: CanvasSubscription;
  };
}

/** 卡片类型组件。 */
export type CanvasCardTypeComponent = ComponentType<CanvasCardProps> & {
  readonly cardType?: CanvasCardTypeDescriptor;
};

/** 注册表里的一项(页面内部用)。 */
export interface CanvasCardTypeEntry {
  readonly id: string;
  readonly component: CanvasCardTypeComponent;
  readonly descriptor: CanvasCardTypeDescriptor;
  readonly priority: number;
  readonly order: number;
  /** 注册顺序;平手时先注册的赢。 */
  readonly sequence: number;
}

/** agent 自定义卡渲染器拿到的 props:在卡片环境上多一个 `options`。 */
export interface CanvasAgentCardProps extends CanvasCardProps {
  /** `card.config.options`(原样;渲染器自己解释)。 */
  readonly options: Readonly<Record<string, unknown>>;
}

/** agent 渲染器描述符。 */
export interface CanvasAgentRendererDescriptor {
  readonly label: LocalizedText;
  readonly priority?: number;
}

/** agent 渲染器组件。 */
export type CanvasAgentRendererComponent = ComponentType<CanvasAgentCardProps> & {
  readonly agentCard?: CanvasAgentRendererDescriptor;
};

/** 注册表里的一件 agent 渲染器。 */
export interface CanvasAgentRendererEntry {
  readonly id: string;
  readonly component: CanvasAgentRendererComponent;
  readonly descriptor: CanvasAgentRendererDescriptor;
  readonly priority: number;
  readonly sequence: number;
}
