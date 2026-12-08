// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `chart.json` 的文档模型(双半共享)。
 *
 * 它是**用户数据的持久形态**:文件是权威,没有缓存层,也没有宿主 domain
 * (见 `docs/architecture/15-cache-and-architecture.md#d-17`)。所以这里只有纯类型与
 * 一份默认文档,校验在 host 侧的 `document/shape.ts` —— 浏览器半不需要重述校验,
 * 它拿到的是 Host 已经验过的文档。
 *
 * 顶层允许未知字段(`[key: string]: unknown`):格式将来只会加字段,读到较新文件的
 * 旧核心必须能原样写回去,否则一次「打开再保存」就会把新字段吃掉。这条约定要求
 * **解析器把未知字段透传**(`{ ...raw, ... }`),而不只是类型上允许。
 *
 * @module dsh-invest/shared/document
 */

import type { MarketKey } from './invest/identity.ts';

/** 图表当前的可视区间(epoch 毫秒;0/0 表示"还没定",由界面铺满数据)。 */
export interface ChartView {
  from: number;
  to: number;
}

/** 图表上的一个脚本指标。 */
export interface Study {
  id: string;
  /**
   * 所属 cell(Vela 的多 cell 布局里一格一个)。老文档没有这一项,
   * 读的时候归到当时的活动 cell。
   */
  cellId?: string;
  language: string;
  visible: boolean;
  title: string;
  /** 脚本指标源码;原生指标没有。 */
  source?: string;
  /** Vela 原生指标类型(与 source 互斥);例如 `volume`。 */
  nativeType?: string;
  /** 脚本声明的参数覆盖;形状由引擎解释,核心只要求它是对象。 */
  inputs?: Record<string, unknown>;
}

/** 图形的一个锚点。 */
export interface DrawingPoint {
  time: number;
  price: number;
}

/** 一段用户画上去的图形。`type` 是图形种类(趋势线/斐波那契…),由界面解释。 */
export interface Drawing {
  id: string;
  type: string;
  style?: { color?: string };
  points: DrawingPoint[];
  label?: string;
}

/** 报告对应的输入数据(哪份文件、多少行、覆盖哪段时间)。 */
export interface ReportSource {
  file: string;
  rows: number;
  from: number;
  to: number;
}

/** 一次回测留下的精简结果。`metrics` 是数值字典,由消费者解释指标名。 */
export interface Report {
  id: string;
  name: string;
  /** 归属的图上脚本;旧报告没有这一项,面板历史只读新报告。 */
  studyId?: string;
  /** 脚本内容的哈希:同一份脚本重复跑应该得到同一个值。 */
  scriptHash: string;
  source: ReportSource;
  /**
   * 指标字典。**值必须是有限数**:NaN/±Infinity 会让文件变成 malformed ——
   * 这些数会进 JSON、进对比、进排序,一个 NaN 会让所有比较静默为假。
   */
  metrics: Record<string, number>;
  /** 结算方式;旧报告没有这一项,缺省按信号模拟读。 */
  mode?: ReportMode;
  /** 运行时刻(epoch 毫秒);旧报告没有这一项。 */
  createdAt?: number;
}

/** 一次回测的结算方式:信号线模拟,或策略脚本自己的券商账本。 */
export type ReportMode = 'signal' | 'strategy';

/** 图表标的的结构化身份：顶栏/状态栏/元数据/取数都用它，不再回头拆 `symbol`。 */
export interface ChartInstrument {
  /** venue / provider id。 */
  readonly venue: string;
  /** 规范市场键；单市场 venue 可缺席。 */
  readonly market?: MarketKey;
  /** 上游 ticker（不含 venue 与市场段）。 */
  readonly ticker: string;
  /** 目录行的资产类别（equity / crypto / …）。 */
  readonly type?: string;
  /** 目录投影的资产类别；`type` 缺省或写成 `stock` 时用它判类别。 */
  readonly assetClass?: string;
  /** 目录投影的市场区域（cn / hk / us / …）；图标只读它，不从 ticker 猜。 */
  readonly region?: string;
  /** 目录里的显示名；用户给图表起的名字在 `ChartDocument.name`，两者互不覆盖。 */
  readonly name?: string;
}

/** 进入分时前的一对画法与周期；由 `chart.open_intraday` 记录、`chart.close_intraday` 恢复。 */
export interface IntradayPrevious {
  priceStyle: string;
  timeframe: string;
}

/** 一份图表文档 —— 也就是 `chart.json` 的内容。 */
export interface ChartDocument {
  schemaVersion: 2;
  revision: number;
  /** 标的的结构化身份（唯一来源）。 */
  instrument: ChartInstrument;
  timeframe: string;
  view: ChartView;
  studies: Study[];
  drawings: Drawing[];
  reports: Report[];
  /** 图表类型(Vela priceStyle: candles / line / area / ...);旧文件没有时用默认。 */
  priceStyle?: string;
  /**
   * 进入分时前的画法与周期。页面自己点「分时」不写这一项（它记在内存里）;
   * 只有宿主动作进入时落盘,所以 `chart.close_intraday` 不依赖页面是否开着。
   */
  intradayPrevious?: IntradayPrevious;
  /** Vela 设置面板的外观配置(`renderer.getConfig()`)。 */
  config?: unknown;
  /** Vela workspace 的完整状态(多 cell / 布局 / 同步 / 每格指标与画线)。 */
  workspace?: unknown;
  /**
   * 多 cell 图的结构化标的，按 Vela cell id 索引。`workspace.charts[]` 是 Vela
   * 自己的状态（含它的 `symbol` 串）；我们的身份以这里为准。
   */
  workspaceInstruments?: Readonly<Record<string, ChartInstrument>>;
  /**
   * 显示名(用户起过的名字)。缺省时界面用标的的 ticker(`BINANCE:BTCUSDT` → `BTCUSDT`),
   * 同名时列表层再加序号(`BTCUSDT 2`);序号与目录名都不写进这份文件 —— 没起过名字的图
   * 应当继续跟着标的走。
   */
  name?: string;
  /** 这份图从哪来的。本地新建的图没有这个字段。 */
  origin?: ChartOrigin;
  /** 未知字段读取时保留(见文件头)。 */
  [key: string]: unknown;
}

/**
 * 一份图的来源与版本 —— 云端「保持更新」的全部依据。
 *
 * `origin` 永远回答「我是从哪拿到这张图的」；朋友那份文件自己带来源时挪进
 * `upstream`，否则溯源链在第二次分享时就断了。
 */
export interface ChartOrigin {
  kind: 'file' | 'cloud';
  /** 云端布局 id（kind: 'cloud' 时必填）。 */
  id?: string;
  /** 版本号：云端发布时打的；file 来源可用内容哈希。 */
  version?: string;
  author?: string;
  url?: string;
  /** 原始文件名，例如 `fabio-workspace-5m.json`。 */
  sourceName?: string;
  importedAt: number;
  /** 导入那一刻的 doc.revision —— 判「本地后来改过没有」的锚。 */
  appliedRevision: number;
  /** 这份文件自己是从哪来的（朋友那次发布/导入的记录）。 */
  upstream?: {
    kind: 'cloud';
    id?: string;
    version?: string;
    author?: string;
    url?: string;
  };
}

/**
 * 新图默认铺的三条原生指标。
 *
 * 用原生类型而不是 Pine:新工作区还没有指标引擎时也该立刻有东西看,而这三条
 * 是 Vela 自带实现(不需要脚本引擎)。只在图表页**第一次打开一张没有 workspace、
 * 也没有指标**的图时铺一次;之后以文档/workspace 为准,用户删掉就不再回来。
 */
export const DEFAULT_CHART_STUDIES: readonly Study[] = [
  {
    id: 'default-bollinger-bands',
    language: 'native',
    visible: true,
    title: 'Bollinger Bands',
    nativeType: 'bollinger-bands',
  },
  {
    id: 'default-macd',
    language: 'native',
    visible: true,
    title: 'MACD',
    nativeType: 'macd',
  },
  {
    id: 'default-rsi',
    language: 'native',
    visible: true,
    title: 'Relative Strength Index',
    nativeType: 'rsi',
  },
];

/**
 * 新图默认 pin 到顶栏周期条（Vela 的 favorite chips）的周期。
 *
 * 只是「常用档位」的界面偏好，不改变图当前的周期；用户可以在周期下拉里随时
 * 取消/追加。取值用 Vela 写法（`60` / `240` / `D`）。
 */
export const DEFAULT_TIMEFRAME_FAVORITES: readonly string[] = ['1', '15', '60', '240', 'D', 'W'];

/**
 * 新工作区的默认文档。
 *
 * 标的选 `BINANCE:BTC/USDT` / `60` 是刻意的:它是设计里的默认视图,也是
 * "第一次打开就有东西可看"的最小前提。revision 0 让第一个提交必然是 1。
 */
export const DEFAULT_CHART_DOCUMENT: ChartDocument = {
  schemaVersion: 2,
  revision: 0,
  instrument: { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' },
  timeframe: '60',
  view: { from: 0, to: 0 },
  studies: [],
  drawings: [],
  reports: [],
};
