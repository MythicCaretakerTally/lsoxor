/**
 * 时序与横截面的请求/响应形状(契约层,**纯类型**)。
 *
 * 本文件刻意没有运行期代码 —— 它描述的是 wire 契约,而 wire 契约的类型面与
 * 实现面分开存放,才能让"契约变了"与"实现变了"在 diff 里一眼可分。
 * (覆盖率配置据此把它排除,理由与 `src/client/types.ts` 相同:
 * 纯类型声明没有可插桩的运行时面。)
 *
 * ## 一件刻意没做的事:Bar 上没有 `knowledgeTime`
 *
 * 知识时间目前在**响应信封**上({@link SeriesResult.asOf} 与 {@link SeriesResult.revision}),
 * 而不是逐点上。理由:一个响应由**一次**读取产生,它要么整份来自同一代数据,
 * 要么整份不算数;把知识时间下沉到每根 bar 会允许"同一份结果里混两代",
 * 而那种结果无法被截断也无法被解释。行情按 `revision` 换代(复权因子修订 ⇒ revision +1),
 * 事件类数据(财报/更正)才需要逐条的知识时间,它们走 `Event` 而不是 `Bar`。
 *
 * 这条决定仍是待裁项（`U-03`）：见 `docs/architecture/05-data.md#u-03`（双时间范围）。
 * @module dsh-invest/shared/market/series
 */

import type { EpochMs, AsOf, Resolution } from './time.ts';
import type { DataField } from './coverage.ts';
import type { DataError } from './result.ts';
import type { InstrumentId } from './ids.ts';

/**
 * 一根 K 线。
 *
 * `open/high/low/close` 必填,其余按需 —— 但**价格是不复权的**。
 * 复权价是衍生物:存下来就再也无法随复权因子的修订而重算,而"界面显示复权价"
 * 是渲染期该做的事(05 §5 规则 1)。
 */
export interface Bar {
  /** 事件时间(这根线的**起始**时刻)。 */
  readonly eventTime: EpochMs;
  /** 开盘价(未复权)。 */
  readonly open: number;
  /** 最高价。 */
  readonly high: number;
  /** 最低价。 */
  readonly low: number;
  /** 收盘价。 */
  readonly close: number;
  /** 成交量。缺省 = 该源不提供,`0` = 真的没有成交。两者不是一回事。 */
  readonly volume?: number;
  /** 成交额。 */
  readonly amount?: number;
  /** 持仓量(期货/期权)。 */
  readonly openInterest?: number;
}

/** 区间。三个字段都可选,但组合出的是**一个**区间语义,不是三次过滤。 */
export interface RangeSpec {
  /** 起始(含)。 */
  readonly from?: EpochMs;
  /** 结束(含)。 */
  readonly to?: EpochMs;
  /** 取最后 N 根;与 `from`/`to` 同时给出时以 `last` 为准。 */
  readonly last?: number;
}

/** 一次时序读取。 */
export interface SeriesRequest {
  /** 标的。 */
  readonly instrumentId: InstrumentId;
  /** 频率。 */
  readonly resolution: Resolution;
  /** 时间基准。**必填** —— 见 `time.ts` 文件头。 */
  readonly asOf: AsOf;
  /** 需要的字段。 */
  readonly fields: readonly DataField[];
  /** 区间。 */
  readonly range: RangeSpec;
}

/**
 * 一次时序读取的结果。
 *
 * 新鲜度字段(`revision` / `fetchedAt` / `stale` / `providerId`)与数据同级 ——
 * 界面必须能说"这份数据是 3 分钟前缓存的、来自哪个源",而不是把缓存假装成实时。
 */
export interface SeriesResult {
  /** 标的。 */
  readonly instrumentId: InstrumentId;
  /** 频率。 */
  readonly resolution: Resolution;
  /** 实际生效的时间基准(服务层可能把它收紧到"数据实际覆盖到的上界")。 */
  readonly asOf: AsOf;
  /**
   * 数据代次。同一代数据内部一致;复权因子等元数据修订后整体 +1。
   * 缓存键**不**含它(含的是 `asOf`),但结果里必须带它,否则无法判断"这两份能不能比"。
   */
  readonly revision: number;
  /** 本地取到这份数据的时刻。 */
  readonly fetchedAt: EpochMs;
  /** 是否来自缓存且可能过期。 */
  readonly stale: boolean;
  /** 数据来源。 */
  readonly providerId: string;
  /** 点集,按 `eventTime` 升序。 */
  readonly bars: readonly Bar[];
}

/** 一次横截面(同一时刻、多标的)读取。 */
export interface PanelRequest {
  /** 标的集合(通常来自一个带 as-of 语义的 `Universe`)。 */
  readonly instrumentIds: readonly InstrumentId[];
  /** 频率。 */
  readonly resolution: Resolution;
  /** 时间基准。 */
  readonly asOf: AsOf;
  /** 需要的字段。 */
  readonly fields: readonly DataField[];
}

/** 横截面结果里的一行。 */
export interface PanelRow {
  /** 标的。 */
  readonly instrumentId: InstrumentId;
  /** 这一格的 K 线;**没有数据时是 `null`**。 */
  readonly bar: Bar | null;
  /** 数据来源;没有数据时为 `null`。 */
  readonly providerId: string | null;
  /** 没有数据时的原因;有数据时为 `null`。 */
  readonly error: DataError | null;
}

/**
 * 横截面结果。
 *
 * **等长 null 对齐**（核心规范之一）：
 *
 * - `rows.length` 与顺序**与请求的 `instrumentIds` 一致** —— 于是 `rows[i]` 永远对应
 *   `instrumentIds[i]`,消费方不需要按 id 重新 join(那个 join 会在有重复 id 或缺行时出错);
 * - 缺席的标的**占一行**,`bar: null` + `error` 说明原因。**`null` 与 `0` 是两件事**
 *   （[05 §5 规则 4](../../../../docs/architecture/05-data.md)）:前者是"这一格没数据",
 *   后者是"这一格的收盘价是 0"。
 *
 * 反面做法(ragged 数组:只返回有数据的行)会把"某一格为什么空"从一个**可回答的问题**
 * 变成"这一行不存在"—— 而后者在界面上只能渲染成空白,用户无法区分"没数据"与"加载失败"。
 */
export interface PanelResult {
  /** 实际生效的时间基准。 */
  readonly asOf: AsOf;
  /** 数据代次。 */
  readonly revision: number;
  /** 本地取到这份数据的时刻。 */
  readonly fetchedAt: EpochMs;
  /** 每行:标的值 + 它自己的来源(允许一个 panel 由多个 provider 拼成)。 */
  readonly rows: readonly PanelRow[];
}
