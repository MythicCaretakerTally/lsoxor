// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 自选(观察列表)的共享契约。
 *
 * ## 这里存的是**用户意图**,不是行情
 *
 * `WatchlistDocument` 只回答「用户把哪些标的放进了哪些分组、顺序/备注/置顶/列宽
 * 是什么」。价格、涨跌幅、成交额、盘口、分时/K 线全部在 `WatchlistQuote` 里,
 * 由 host 的 quote source 现取,永远不落进 `watchlist.json`。
 *
 * 这条边界不是洁癖:价格一旦进文件,「昨天收盘」与「今天最新」就会在同一个字段上
 * 打架,而文件是用户可编辑、可迁移、可导入导出的 —— 一份带价格的文档在任何一次
 * 导入之后都会变成一份**看起来可信的假行情**。
 *
 * ## membership 而不是「股票列表」
 *
 * `WatchlistItem` 是 membership(某只票在某个分组里的一条记录),`id` 是它自己的
 * 稳定 id。同一只票可以在「核心自选」与「半导体」各有一条 membership:
 * 从半导体删掉它不该把它从核心自选里一起删掉。详情见 `WATCHLIST-SCHEMA.md`。
 *
 * ## 标的身份是三个字段,不是一串 id
 *
 * 条目自带 `venue` / `ticker`(/ `market`)。读取、报价、图表与动作都从这里读身份;
 * 需要字符串的地方(图表符号、`VENUE[:MARKET]:TICKER`)由
 * `instrumentSymbolOf` 从结构拼出来,任何地方都不再从串里反解。
 *
 * @module dsh-invest/shared/watchlist
 */

import type { MarketFamily } from './invest/identity.ts';

/** 自选走势的周期；`1d` 是场馆不提供日内周期时的日线退路。 */
export type SparkInterval = '1m' | '5m' | '15m' | '30m' | '1h' | '1d';

/**
 * `watchlist.json` 的当前 schema 版本。
 *
 * `3` 是第一条只存结构化标的的版本(条目带 venue/ticker/name,不再有 instrumentId
 * 与 labels)。更老的版本整份 `invalid`,更新的版本 `not-implemented`,都不猜。
 */
export const WATCHLIST_SCHEMA_VERSION = 3;

/**
 * 客户端扩展面(`ctx.invest.watchlist`)的能力清单。
 *
 * 与 `INVEST_FEATURES` 同样的纪律:**只增不减**;子插件按它探测,不比较版本号。
 */
export const WATCHLIST_FEATURES = [
  /** `registerColumn`:给主表加一列。 */
  'watchlist:columns',
  /** `registerRowAction`:给右键/行菜单加一个动作。 */
  'watchlist:rowActions',
  /** `registerDetailTab`:给详情面板加一个 tab。 */
  'watchlist:detailTabs',
  /** `on(...)`:订阅 select/add/remove/move/import 事件。 */
  'watchlist:events',
] as const;

/**
 * host 服务的能力清单。
 *
 * 与客户端面分开:一个部署可能有文档存储而没有 quote source(反之亦然),
 * 子插件要看的是**它需要的那一个**能力,而不是服务在不在。
 */
export const WATCHLIST_HOST_FEATURES = [
  /** `get` / `replace` / `commit`。 */
  'watchlist:document',
  /** `getQuotes`。 */
  'watchlist:quotes',
  /** `subscribe`(doc 变更通知)。 */
  'watchlist:changes',
] as const;

/**
 * 文档的安全上限。
 *
 * 刻意**不是** 1,000:自选可以很长,10,000 行必须能读写。上限只是防止一次
 * 误导入把 JSON 变成几百 MB 的护栏,默认值远大于任何真实自选。
 */
export const WATCHLIST_LIMITS = {
  /** `items[]` 上限。 */
  items: 50_000,
  /** `groups[]` 上限。 */
  groups: 1_000,
  /** 文件字节上限(8 MB)。 */
  bytes: 8 * 1024 * 1024,
  /** 行情一次请求的 instrument 数上限(可见窗口远小于它)。 */
  quoteBatch: 500,
  /** 一次订阅的列字段上限。 */
  quoteFields: 64,
} as const;

/** 分组颜色。用语义 token,不存 hex —— hex 在宿主换主题后就不对了。 */
export type WatchlistGroupColor = 'accent' | 'blue' | 'green' | 'red' | 'muted';

/** 动态分组的最近一次运行状态。 */
export type WatchlistDynamicStatus = 'idle' | 'running' | 'ok' | 'error';

/** 生成 SQL 时一并确定的刷新路径。 */
export type WatchlistDynamicRefresh = 'sql' | 'prompt';

/**
 * 动态分组的选股定义。
 *
 * 只存**用户意图 + 运行元数据**;选出来的 membership 仍是普通 items(带
 * `origin: 'dynamic'`)。行情永远不落盘。
 */
export interface WatchlistDynamicGroup {
  /** 自然语言选股问句。 */
  readonly prompt: string;
  /** 宿主 LLM 的 provider route。 */
  readonly provider: string;
  /** 宿主 LLM 的模型 id。 */
  readonly model: string;
  /** 模型生成的一条只读 SQL。 */
  readonly sql?: string;
  /**
   * 模型在生成 SQL 时一并决定：后续刷新只重跑 `sql`，还是每次按 `prompt`
   * 重新生成。缺省按 `sql`。
   */
  readonly refreshMode?: WatchlistDynamicRefresh;
  /** 最近一次成功/失败/开始运行的时间。 */
  readonly lastRunAt?: number;
  /** 最近一次运行状态。 */
  readonly lastStatus?: WatchlistDynamicStatus;
  /** 最近一次失败的可读原因(不存 stack)。 */
  readonly lastError?: string;
  /** LLM 给出的选股理由(可选,只展示)。 */
  readonly rationale?: string;
}

/** AI 指标的调用模式。 */
export type WatchlistAiMetricMode = 'each' | 'group';

/** AI 指标的值类型。 */
export type WatchlistAiMetricKind = 'number' | 'text';

/**
 * 数值指标的正负怎么映射到涨跌色。
 *
 * `higher-is-up` 是默认:正数用「涨」色,负数用「跌」色。`lower-is-up` 用于
 * 「越低越好」的指标(估值分、风险分)。`none` 不上色。
 */
export type WatchlistAiDirection = 'higher-is-up' | 'lower-is-up' | 'none';

/**
 * AI 列里的一个指标。
 *
 * 一个指标就是一次模型计算(或每组一次);列里的 1–2 个指标决定单元格有几行。
 * 定义属于**用户意图**,随分组存进 `watchlist.json`;算出来的值不在这里。
 */
export interface WatchlistAiMetric {
  /** 稳定 id;同一列内唯一。 */
  readonly id: string;
  /** 短标签;2 个指标时必填,表头第二行用它。 */
  readonly label?: string;
  /** 给模型的指令。 */
  readonly prompt: string;
  /** `each` 每个标的一次调用;`group` 整组一次调用。 */
  readonly mode: WatchlistAiMetricMode;
  readonly kind: WatchlistAiMetricKind;
  /** 数值指标的小数位。 */
  readonly decimals?: 0 | 1 | 2 | 3;
  /** 数值指标的后缀(`%` / `分` / `x`);空串表示不写。 */
  readonly suffix?: string;
  /** 数值指标的正负方向。 */
  readonly direction?: WatchlistAiDirection;
  readonly provider: string;
  readonly model: string;
  /** 允许联网检索。 */
  readonly web?: boolean;
}

/** 自选表里的一列 AI 指标组。 */
export interface WatchlistAiColumn {
  /** 稳定 id;同一分组内唯一。 */
  readonly id: string;
  /** 表头主标题。 */
  readonly name: string;
  /** 1–2 个指标,顺序即单元格行序。 */
  readonly metrics: readonly WatchlistAiMetric[];
}

/** 一个分组。最多两级;`parentId` 必须指向同文件的另一个分组。 */
export interface WatchlistGroup {
  /** 稳定 id,不可复用。 */
  readonly id: string;
  /** 显示名。 */
  readonly name: string;
  /** 二级分组的父 id;顶层为 `null`。 */
  readonly parentId: string | null;
  /** 同层排序。 */
  readonly order: number;
  /** 可选颜色 token。 */
  readonly color?: WatchlistGroupColor;
  /** 一句话描述(管理页展示,最多 60 词)。 */
  readonly description?: string;
  /**
   * 日级浏览计数:`YYYY-MM-DD` → 当天被选中的次数。
   *
   * 由宿主持久化(客户端通过 patch 写回),不是 localStorage;管理页按
   * `Object.keys(views).length` 算「浏览天数」。
   */
  readonly views?: Readonly<Record<string, number>>;
  /** 动态分组定义;普通分组没有。 */
  readonly dynamic?: WatchlistDynamicGroup;
  /** AI 列(0–20 个);定义随分组保存,值不在这里。 */
  readonly aiColumns?: readonly WatchlistAiColumn[];
}

/** membership id。React key / remove / move 都用它。 */
export type WatchlistMembershipId = string;

/**
 * 一条 membership 的标的身份。
 *
 * 三个字段就是全部:读取、报价、图表与动作都从这里拿身份,不从字符串反解。
 */
export interface WatchlistInstrumentRef {
  /** 行情来源 id(venue)。 */
  readonly venue: string;
  /** 规范市场键(`spot` / `linear-usdt` / …);单市场 venue 可缺省。 */
  readonly market?: string;
  /** 源侧 ticker(不含 venue / 市场段)。 */
  readonly ticker: string;
}

/**
 * 自选行交给图表的结构化标的。
 *
 * 图表不再从 `venue:ticker` 串反解市场轴与名字:自选把写入时记下的名字、源投影的
 * 资产类别一起带过去,Vela 的顶栏/provider 直接读这些字段。
 */
export interface WatchlistChartTarget extends WatchlistInstrumentRef {
  /** 加入时从目录记下的显示名。 */
  readonly name?: string;
  /** 源投影的资产类别(crypto / equity / etf / …)。 */
  readonly assetClass?: string;
}

/** 一条自选记录(某只票在某个分组里的一次 membership)。 */
export interface WatchlistItem extends WatchlistInstrumentRef {
  /** membership id。 */
  readonly id: WatchlistMembershipId;
  /** 市场家族;由核心按 `market` 投影,子插件不再自己解析市场键。 */
  readonly family?: MarketFamily;
  /** 加入时从目录记下的显示名;行情还没到时首屏用它。 */
  readonly name?: string;
  /** 所属分组;必须存在。 */
  readonly groupId: string;
  /** 组内排序。 */
  readonly order: number;
  /** 组内置顶。缺省 false。 */
  readonly pinned?: boolean;
  /** 备注;只属于这条 membership。 */
  readonly note?: string;
  /** 用户标签;不是行情分类。 */
  readonly tags?: readonly string[];
  /** 加入时间(epoch ms)。 */
  readonly addedAt: number;
  /** 来源:用户手动加入,还是动态分组刷新写入。 */
  readonly origin?: 'manual' | 'dynamic';
}

/** 排序方向。 */
export type WatchlistSortDirection = 'asc' | 'desc';

/** 本自选自己的排序。 */
export interface WatchlistSort {
  /** 列 id;未知 id 由界面回落到默认。 */
  readonly key: string;
  readonly dir: WatchlistSortDirection;
}

/** 一列的视图状态。 */
export interface WatchlistColumnView {
  /** 列 id(内建列或插件列)。未知 id **保留**,插件卸载后不丢。 */
  readonly id: string;
  /** 非负的显示顺序。 */
  readonly order: number;
  /** 宽度;界面夹到 40–600。 */
  readonly width: number;
  /** 是否显示。 */
  readonly visible: boolean;
}

/** 本自选自己的视图状态(列 + 排序)。 */
export interface WatchlistView {
  readonly sort: WatchlistSort;
  readonly columns: readonly WatchlistColumnView[];
}

/** `watchlist.json` 的完整形状。 */
export interface WatchlistDocument {
  readonly schemaVersion: 3;
  /** 每次写 +1;CAS 用它。 */
  readonly revision: number;
  /** 创建时间(epoch ms)。 */
  readonly createdAt: number;
  /** 最后一次写的时间(epoch ms)。 */
  readonly updatedAt: number;
  readonly groups: readonly WatchlistGroup[];
  /** membership 列表,不是「股票主数据」。 */
  readonly items: readonly WatchlistItem[];
  /** 本自选的列/排序;可选。 */
  readonly view?: WatchlistView;
}

/**
 * 自选文档的增量帧。
 *
 * 基准是 `baseRevision`；客户端当前 revision 与它不等时必须整份重读。宿主只在
 * 「变化不大」时发它，首帧、revision 回退与大改都发完整文档。
 */
export interface WatchlistDocumentDelta {
  readonly baseRevision: number;
  readonly items?: {
    readonly upsert?: readonly WatchlistItem[];
    readonly remove?: readonly string[];
  };
  readonly groups?: {
    readonly upsert?: readonly WatchlistGroup[];
    readonly remove?: readonly string[];
  };
  readonly view?: WatchlistView;
}

/**
 * 一次行情读取的结果条目。
 *
 * `providerId` / `asOf` / `fetchedAt` / `stale` 是**元数据**,不是文档字段:
 * 界面据它们显示「刷新于 / 已过期」,但它们永远不落盘。
 */
export interface WatchlistQuote {
  /**
   * 对齐键:结构化请求由报价面从 `venue`/`market`/`ticker` 拼出
   * (`instrumentRefKey`),旧 `ids` 订阅路径回显请求的 id。**不反解析**。
   */
  readonly key: string;
  /** 场所 id；由报价源在归一后的行上给出。 */
  readonly venue?: string;
  /** 源侧 ticker（不含 venue / 市场段）。 */
  readonly ticker?: string;
  /** 代码(行情优先于条目名)。 */
  readonly code?: string;
  /** 名称(行情面的显示名;与条目名冲突时条目名优先,见 displayNameOf)。 */
  readonly name?: string;
  /** 市场。 */
  readonly market?: string;
  /** 最新价:最近一根**日内**收盘价(没有日内线时退回日线收盘)。 */
  readonly price: number;
  /** 前收:上一根**日线**收盘价。涨跌幅按它算,所以是 24h 变化。 */
  readonly prevClose: number;
  /** 涨跌幅(百分数,例如 1.23 表示 +1.23%)。 */
  readonly pct: number;
  /** 涨跌额。 */
  readonly chg: number;
  /** 最后一根日线的开盘价。 */
  readonly open?: number;
  /** 最后一根日线的最高价。 */
  readonly high?: number;
  /** 最后一根日线的最低价。 */
  readonly low?: number;
  /** 最后一根日线的成交量(基础货币量)。 */
  readonly volume?: number;
  /** 成交额。feed 给的是 `volume * price` 的近似值,不是交易所口径。 */
  readonly amount?: number;
  readonly turnover?: number;
  readonly vr?: number;
  /**
   * 资金费率(永续合约,百分数:0.01 表示 +0.01%);现货/股票没有这一项。
   *
   * 只有 quote source 给得出的时候才有值。缺了就显示 `—`,不按 0 画 —— 费率未知
   * 与费率为零是两件事(前者是「没有这个市场」,后者是「此刻多空平衡」)。
   */
  readonly funding?: number;
  /** 非基础字段的稀疏映射；缺席 = 不知道，不补 0。 */
  readonly cells?: Readonly<Record<string, number | string>>;
  /** 字段级时间戳（wire field id → epoch ms）；缺席 = 该字段没有更新时间。 */
  readonly fieldAsOf?: Readonly<Record<string, number>>;
  /**
   * 走势序列：日内收盘（周期见 `sparkInterval`）或场馆不提供日内线时的日线收盘退路。
   * 点的周期见 {@link sparkInterval}。
   */
  readonly spark?: readonly number[];
  /**
   * 走势点的周期。缺省按 `1m` 处理；`5m`/`15m`/`30m`/`1h` 是场馆声明的日内周期，
   * `1d` 是场馆不声明日内周期时用最近日线画的多日走势。
   */
  readonly sparkInterval?: SparkInterval;
  /** 与 `spark` 同长的窗口 VWAP（均价线）；缺省 = 没有均价线。 */
  readonly sparkAverage?: readonly number[];
  /** 与 `spark` 同长的分钟成交量；缺口给 0。缺省 = 没有量数据。 */
  readonly sparkVolume?: readonly number[];
  /** 与 `spark` 同长的走势点时间（epoch ms，bar 开盘时刻）。 */
  readonly sparkTimes?: readonly number[];
  /**
   * 分时线的横轴:本场的绝对交易窗口。
   *
   * 客户端按每个点的真实时间在这些窗口里定位，午休与缺分钟都不会被摊平。
   * 缺省(24/7 市场)按点数铺满。
   */
  readonly sparkAxis?: {
    /** 升序、半开的连续竞价窗口 `[start, end)`，午休在中间断开。 */
    readonly windows: ReadonlyArray<readonly [number, number]>;
  };
  /** 行情来源 id(`<plugin>:<local>`)。 */
  readonly providerId: string;
  /** 行情**数据点**的时间(最后一根 bar 的开盘时间),不是取数时间。 */
  readonly asOf: number;
  /** 取到这份行情的时间。 */
  readonly fetchedAt: number;
  /**
   * 是否超出**实时窗口**(`asOf` 到 `fetchedAt` 的差;不是按 bar 的日期)。
   *
   * `true` 只说明「这不是刚刚的价格」;界面再把它分成「延迟」(窗口内到 30 分钟)
   * 与「过期」(更老),见 watchlist 插件的 `quoteStatusOf`。所以一份 `stale: true`
   * 的行情仍可能显示「延迟」——两处用同一个起点,不是两个真相。
   */
  readonly stale: boolean;
}

/** 自选文档的作用域。`workspace` 是绝对路径(服务端解析,不信客户端)。 */
export type WatchlistScope =
  | { readonly kind: 'workspace'; readonly workspace: string }
  | { readonly kind: 'global' };

/**
 * 一次报价请求里的单个标的:只有结构化字段。
 *
 * 回包的 `WatchlistQuote.key` 由报价面从这三个字段拼出,调用方按同一个
 * `instrumentRefKey` 对齐;没有需要拆的字符串。
 */
export type WatchlistQuoteTarget = WatchlistInstrumentRef;

export interface WatchlistQuoteQuery {
  readonly scope: WatchlistScope;
  readonly targets: readonly WatchlistQuoteTarget[];
}

/**
 * 行情来源。
 *
 * `quote` 是必需的最小面;`panel` 给详情页的盘口/五档用,可选 —— 缺了详情页
 * 只显示「暂无盘口」,而不是整块失效。
 */
export interface WatchlistQuoteSource {
  /** 必须 `<plugin>:<local>`。 */
  readonly id: string;
  /** 批量行情。只应查询传入的 instrument(通常是可见窗口)。 */
  quote(query: WatchlistQuoteQuery): Promise<readonly WatchlistQuote[]>;
  /** 可选:单只标的的盘口快照。 */
  panel?(query: WatchlistQuoteQuery): Promise<readonly WatchlistQuote[]>;
}

/** 文档来源。界面据此说清「现在这份是从哪来的」。 */
export type WatchlistDocumentSource = 'file' | 'backup' | 'default';

/** 文档读取结果(三态 + 来源)。 */
export type WatchlistReadResult =
  | {
      readonly ok: true;
      readonly document: WatchlistDocument;
      readonly source: WatchlistDocumentSource;
    }
  | {
      readonly ok: false;
      readonly code: 'invalid' | 'unreadable' | 'not-implemented' | 'too-large';
      readonly message: string;
      /** 是否可以「修好文件/恢复备份后重试」。 */
      readonly retryable: boolean;
    };

/** 一次写入的结论。 */
export type WatchlistCommit =
  | { readonly ok: true; readonly document: WatchlistDocument }
  | {
      readonly ok: false;
      readonly code: 'stale-revision' | 'invalid' | 'too-large' | 'io-error' | 'unavailable';
      readonly message: string;
      /** 冲突时文件当前的 revision(调用方据此重读)。 */
      readonly revision?: number;
    };

/** 行情读取结果。 */
export type WatchlistQuoteResult =
  | { readonly ok: true; readonly quotes: readonly WatchlistQuote[] }
  | {
      readonly ok: false;
      readonly code: 'quote-source-missing' | 'quote-failed';
      readonly message: string;
    };

/** 新增一条 membership 的入参(服务端分配 id/order/addedAt)。 */
export interface WatchlistAddition extends WatchlistInstrumentRef {
  /** 目录里的显示名;写入条目,首屏不必等行情。 */
  readonly name?: string;
  /** 市场家族;由调用方从目录投影带上,缺省按 market 投影。 */
  readonly family?: MarketFamily;
  readonly groupId: string;
  readonly note?: string;
  readonly tags?: readonly string[];
  readonly pinned?: boolean;
}

/** 一次批量写入的操作。所有操作在**同一把 revision 锁**下原子应用。 */
export type WatchlistOp =
  | { readonly kind: 'add'; readonly items: readonly WatchlistAddition[] }
  | { readonly kind: 'remove'; readonly itemIds: readonly string[] }
  | { readonly kind: 'remove-instrument'; readonly instrument: WatchlistInstrumentRef }
  | { readonly kind: 'move'; readonly itemIds: readonly string[]; readonly groupId: string }
  | { readonly kind: 'pin'; readonly itemIds: readonly string[]; readonly pinned: boolean }
  | { readonly kind: 'view'; readonly view: WatchlistView }
  | {
      /** 浅合并(导入/整表编辑/一次改多项)。数组字段整块替换。 */
      readonly kind: 'patch';
      readonly patch: Partial<Pick<WatchlistDocument, 'groups' | 'items' | 'view'>>;
    };

/**
 * host 半的自选服务面(`ctx.investWatchlists`)。
 *
 * 所有写操作都带 `baseRevision`:两个窗口同时编辑时,后到的那个拿到
 * `stale-revision`,必须重读而不是覆盖。
 */
export interface WatchlistHostService {
  /** 能力清单(见 {@link WATCHLIST_HOST_FEATURES})。 */
  readonly features: readonly string[];
  /** 读文档(三态 + 来源)。 */
  get(scope: WatchlistScope): Promise<WatchlistReadResult>;
  /** 整份替换(导入/重置)。 */
  replace(
    scope: WatchlistScope,
    document: WatchlistDocument,
    baseRevision: number,
  ): Promise<WatchlistCommit>;
  /** 新增 membership;同一分组里的同一标的(venue+market+ticker)重复会被拒。 */
  add(
    scope: WatchlistScope,
    items: readonly WatchlistAddition[],
    baseRevision: number,
  ): Promise<WatchlistCommit>;
  /** 按 membership id 删除。 */
  remove(
    scope: WatchlistScope,
    itemIds: readonly string[],
    baseRevision: number,
  ): Promise<WatchlistCommit>;
  /** 删除一只标的的**所有** membership。 */
  removeInstrument(
    scope: WatchlistScope,
    instrument: WatchlistInstrumentRef,
    baseRevision: number,
  ): Promise<WatchlistCommit>;
  /** 改 membership 的 groupId(不是复制)。 */
  move(
    scope: WatchlistScope,
    itemIds: readonly string[],
    groupId: string,
    baseRevision: number,
  ): Promise<WatchlistCommit>;
  /** 一次应用多个操作(HTTP 的 PUT 用这条,保证顺序与原子性)。 */
  commit(
    scope: WatchlistScope,
    ops: readonly WatchlistOp[],
    baseRevision: number,
  ): Promise<WatchlistCommit>;
  /** 订阅某个作用域的文档变更。 */
  subscribe(scope: WatchlistScope, listener: () => void): () => void;
  /** 取行情;没有 source 时返回 `quote-source-missing`。 */
  getQuotes(
    scope: WatchlistScope,
    targets: readonly WatchlistQuoteTarget[],
    fields?: readonly string[],
  ): Promise<WatchlistQuoteResult>;
}

/**
 * 价格类字段名。
 *
 * 文档里出现其中任何一个就是 `invalid`。故意把 `volume`
 * 也列进来:成交量同样不是用户意图。`funding` 同理:资金费率是行情,不是用户
 * 写进自选文档的东西。
 */
export const WATCHLIST_PRICE_FIELDS = [
  'price',
  'pct',
  'chg',
  'amount',
  'turnover',
  'vr',
  'funding',
  'prevClose',
  'open',
  'high',
  'low',
  'volume',
  'bid',
  'ask',
] as const;

/** 贡献 id 的命名空间规则:`<plugin>:<local>`,两段都非空。 */
const CONTRIBUTION_ID = /^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$/;

/**
 * 一个贡献 id 是否带合法命名空间。
 * @param id - 待检查的 id。
 * @returns 合法时为 true。
 */
export function isWatchlistContributionId(id: string): boolean {
  return CONTRIBUTION_ID.test(id);
}

/**
 * 递归找出对象里出现的价格类字段名(fixture 审计与解析共用)。
 *
 * 只认**键名**,不做数值校验:一个叫 `price` 的字符串同样危险 —— 它会在下一次
 * 有人把它当数字用的时候变成 `NaN`。
 * @param value - 待检查的值。
 * @param path - 递归路径(错误消息用)。
 * @returns 第一个命中的 `路径.字段`,没有时为 undefined。
 */
export function findPriceField(value: unknown, path = '$'): string | undefined {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const hit = findPriceField(value[index], `${path}[${index}]`);
      if (hit !== undefined) return hit;
    }
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  for (const [key, inner] of Object.entries(value)) {
    if ((WATCHLIST_PRICE_FIELDS as readonly string[]).includes(key)) return `${path}.${key}`;
    const hit = findPriceField(inner, `${path}.${key}`);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

/**
 * 审计一份值,发现价格字段就抛错。
 *
 * 生产路径**不**在渲染期调用它(那是解析器的职责);它是测试与导入前的最后一道
 * 断言:任何一份即将落盘的文档都不该带价格。
 * @param raw - 待审计的值。
 */
export function assertNoPriceFields(raw: unknown): void {
  const hit = findPriceField(raw);
  if (hit !== undefined) {
    throw new TypeError(`自选文档不允许包含行情字段(${hit})`);
  }
}
