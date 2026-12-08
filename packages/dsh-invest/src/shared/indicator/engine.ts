/**
 * 指标引擎的契约面(双半共享)。
 *
 * 指标引擎 = 在**单标的**的 bars 上跑一段脚本,产出与 bars 等长的指标线(可选再带
 * 买卖标记);带 `strategy()` 声明的脚本还产出一份券商结算结果(成交与逐 K 线净值)。
 * 想清楚它**不是**什么:它能算动量、波动率这类逐标的的序列,但算不了
 * 横截面上的排序与中性化 —— 那是因子引擎的活,输入是面板(标的 × 时间)而不是一根
 * 序列(见 [18 §5](../../../../../docs/architecture/18-domain-relations.md))。
 *
 * 这里只有**形状**:执行体(`IndicatorEngine`)由子插件实现(`dsh-invest-pine`),
 * 核心只认识「有哪些引擎可用」与「怎么调它」,不认识它怎么执行。这条边界是许可证
 * 要求的结构投影:AGPL 的运行时不能进 MIT 的核心。
 *
 * 因此 `velaEngine()` 的返回值刻意是 `unknown` —— 核心不 import Vela,也从不解释
 * 那个对象,只是原样转交给图表适配器。
 *
 * @module dsh-invest/shared/indicator/engine
 */

import type { ActionSide } from '../actions.ts';

/** 一个已注册指标引擎的可序列化描述,进 `list_actions` 的 `indicatorEngines`。 */
export interface IndicatorEngineInfo {
  /** 语言 id,例如 `pine`。 */
  readonly language: string;
  /** 在哪一侧注册的。 */
  readonly side: ActionSide;
  /** 是否支持增量重算(只有图表适配器有)。 */
  readonly incremental?: boolean;
}

/** 一根 K 线(指标引擎的输入单位)。 */
export interface IndicatorBar {
  /** epoch 毫秒。 */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

/** 一条指标线。`values` 与输入 bars 等长,缺失点是 `null` 而不是 `NaN`。 */
export interface IndicatorPlot {
  title: string;
  color?: string;
  values: (number | null)[];
}

/** 图上的一条标记(成交或信号)。 */
export interface IndicatorMarker {
  time: number;
  price: number;
  kind: 'buy' | 'sell' | 'signal';
  text?: string;
}

/** 一条告警。`line` 是脚本里的行号(拿得到就给)。 */
export interface IndicatorWarning {
  line?: number;
  message: string;
}

/** 策略脚本的一笔已平仓交易。`size` 带符号:正数做多,负数做空。 */
export interface IndicatorStrategyTrade {
  entryTime: number;
  entryPrice: number;
  exitTime: number;
  exitPrice: number;
  size: number;
  /** 已扣佣金的已实现盈亏。 */
  profit: number;
}

/**
 * 策略脚本的券商结算结果。
 *
 * 只有带 `strategy()` 声明的脚本才产出它。`equity` 与输入 bars 等长、按下标对齐,
 * 是逐 K 线的盯市净值;成交与它同属一个账本,不要拿两边的数字互相推算。
 */
export interface IndicatorStrategyResult {
  initialCapital: number;
  trades: IndicatorStrategyTrade[];
  equity: { time: number; value: number }[];
  /**
   * 引擎自己的盘中路径最大回撤(正整数百分比)。缺省时宿主按收盘权益算,
   * 那是下界:同一根 K 线内先跌后收的路径只看收盘会漏掉。
   */
  maxDrawdownPct?: number;
}

/** 一次脚本运行的产出。 */
export interface IndicatorOutput {
  plots: IndicatorPlot[];
  markers?: IndicatorMarker[];
  warnings?: IndicatorWarning[];
  strategy?: IndicatorStrategyResult;
}

/** 指标引擎能做什么。清单里只暴露 `incremental`,但这三项决定了适配器的接法。 */
export interface IndicatorEngineCapabilities {
  /** 支持只重算最后 N 根(图表拖动/实时更新时用)。 */
  incremental: boolean;
  /** 需要知道可视区间(只有图表适配器会要)。 */
  visibleRange: boolean;
  /** 接受 `inputs` 覆盖脚本声明的参数。 */
  inputs: boolean;
}

/**
 * 一个指标引擎。
 *
 * `language` 同时是注册表的 id:同一个语言注册两次会抛错,而不是让后注册的静默赢。
 * 一个语言一个引擎是刻意的 —— 同一段脚本只该有一个执行体,否则「图上这条线和
 * 回测里那条线算得不一样」会变成一个没人能解释的问题。
 */
export interface IndicatorEngine {
  readonly language: string;
  readonly side: 'client' | 'host';
  readonly capabilities: IndicatorEngineCapabilities;
  run(
    script: string,
    bars: readonly IndicatorBar[],
    opts?: { inputs?: Record<string, unknown>; signal?: AbortSignal },
  ): Promise<IndicatorOutput>;
  /** 图表适配器工厂;核心不 import Vela,只把它原样交给 `vela-controller`。 */
  velaEngine?(): unknown;
}
