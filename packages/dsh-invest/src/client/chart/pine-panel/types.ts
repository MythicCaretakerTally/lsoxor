// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Pine 面板与宿主之间的窄契约。
 *
 * @module dsh-invest/client/chart/pine-panel/types
 */

import type { ChartBacktestDetail, ChartBacktestRun } from '../../../client/backtest-api.ts';
import type { ChartDocument, Report, Study } from '../../../shared/document.ts';

/** 面板持久化的一个脚本标签。 */
export interface PineTab {
  id: string;
  /** 已经应用到图上的脚本 id;草稿没有。 */
  studyId?: string;
  source: string;
  inputs: Record<string, unknown>;
  /** 该标签上次选择的自定义回测区间；空表示最近 1000 根。 */
  fromDay?: string;
  toDay?: string;
  title?: string;
  updatedAt: number;
}

/** 抽屉标签。 */
export type PineDrawerTab = 'run' | 'log' | 'error';

/** 持久化的面板状态。 */
export interface PinePanelState {
  tabs: PineTab[];
  activeId?: string;
  drawer: { open: boolean; tab: PineDrawerTab; height: number };
  /** 底部抽屉模式下的整块面板高度；右侧栏模式不写。 */
  panelHeight?: number;
}

/** 脚本声明里的输入。形状对齐 Vela 的 `InputSchema`。 */
export interface PineInputField {
  key: string;
  title: string;
  type: string;
  defval: string | number | boolean;
  min?: number;
  max?: number;
  step?: number;
  options?: readonly string[];
  group?: string;
  inline?: string;
  when?: unknown;
  tooltip?: string;
}

/** prepare 的结果;token 不跨出宿主。 */
export interface PreparedPineScript {
  inputs: readonly PineInputField[];
  meta: { title?: string; shorttitle?: string; overlay?: boolean };
}

/** 一次暂存回测。 */
export type StagedPineRun = ChartBacktestRun;

/** 一次回测的明细。 */
export type PineRunDetail = ChartBacktestDetail;

/** 面板打开时从宿主读到的快照。 */
export interface PineChartSnapshot {
  slug: string;
  studies: readonly Study[];
  reports: readonly Report[];
  panel: PinePanelState;
  document: ChartDocument;
}

/** 指标脚本的一次运行记录(面板会话内)。 */
export interface PineIndicatorRun {
  id: string;
  at: number;
  studyId: string;
  title: string;
  inputs: Readonly<Record<string, unknown>>;
  plots: readonly { title: string; color?: string; values: readonly (number | null)[] }[];
  markers: number;
  bars: number;
  timeframe: string;
  warnings: readonly { message: string; line?: number }[];
  ms: number;
}

/** 暂存请求。 */
export interface StagePineRunRequest {
  study: string;
  source: string;
  inputs: Readonly<Record<string, unknown>>;
  from?: number;
  to?: number;
}

/** 面板宿主端口。视图只认识这些方法。 */
export interface PinePanelHost {
  readonly slug: string;
  snapshot(): Promise<PineChartSnapshot>;
  prepare(source: string, signal?: AbortSignal): Promise<PreparedPineScript>;
  validate(source: string): Promise<{ ok: true } | { ok: false; message: string }>;
  applyStudy(study: Study): Promise<void>;
  setStudyInputs(studyId: string, inputs: Readonly<Record<string, unknown>>): Promise<void>;
  flushStudies(): Promise<void>;
  runIndicator(source: string, inputs: Readonly<Record<string, unknown>>): Promise<PineIndicatorRun>;
  stageRun(request: StagePineRunRequest): Promise<StagedPineRun>;
  commitRun(name: string): Promise<void>;
  readRun(name: string, signal?: AbortSignal): Promise<PineRunDetail>;
  savePanel(state: PinePanelState): Promise<void>;
}
