// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 原生指标选择器需要的最小图表端口。
 *
 * 这里刻意不 import Vela 的类型：控制器把 Vela handle 压成这几个字段，选择器
 * 只认自己的形状。脚本添加走 shell 的 `addIndicator`，与代码编辑器同一条路径。
 *
 * @module dsh-invest/client/chart/indicators-port
 */

import type {
  ChartIndicatorsApi,
  IndicatorAddInput,
  IndicatorHandleView,
  NativeIndicatorMeta,
  NativeInputMeta,
} from '../../shared/chart-contributions/types.ts';

/** Vela 的 native 目录条目（结构子集）。 */
export interface NativeCatalogEntry {
  readonly type: string;
  readonly title: string;
  readonly supported: boolean;
  readonly present: boolean;
  readonly multiInstance?: boolean;
  readonly beta?: boolean;
  readonly inputs?: readonly NativeInputMeta[];
}

/** Vela 的 handle（结构子集）。 */
export interface NativeHandleEntry {
  readonly id: string;
  readonly title: string;
  readonly nativeType?: string;
  readonly source?: string;
  readonly language?: string;
  readonly visible: boolean;
  inputValues(): Record<string, unknown>;
  remove(): void;
}

/** 原生图表接缝。 */
export interface NativeChartLike {
  availableNativeIndicators(): Promise<readonly NativeCatalogEntry[]>;
  indicators(): readonly NativeHandleEntry[];
  addNativeIndicator(type: string, options?: { inputs?: Record<string, unknown> }): unknown;
  openSettings?(id: string): void;
}

/** 造 native 指标端口。 */
export function createNativeIndicatorsApi(options: {
  readonly chart: NativeChartLike | undefined;
  /** 通过 shell 添加；缺省退回 chart.addNativeIndicator。 */
  readonly addNative?: (type: string, inputs?: Record<string, unknown>) => void;
  /** 通过 shell 添加脚本；详情页不传，脚本会被拒绝。 */
  readonly addScript?: (input: { id: string; title: string; script: string }) => void;
  /** 原生描述符的输入 schema；缺省读目录条目的 inputs。 */
  readonly inputsOf?: (type: string) => readonly NativeInputMeta[];
  /** 是否允许脚本；缺省 false，图表页显式打开。 */
  readonly allowScripts?: boolean;
}): ChartIndicatorsApi {
  const chartOf = (): NativeChartLike | undefined => options.chart;
  const handles = (): readonly IndicatorHandleView[] => {
    const chart = chartOf();
    if (chart === undefined) return [];
    return chart.indicators().map((handle) => ({
      id: handle.id,
      title: handle.title,
      ...(handle.nativeType === undefined ? {} : { nativeType: handle.nativeType }),
      ...(handle.source === undefined ? {} : { source: handle.source }),
      ...(handle.language === undefined ? {} : { language: handle.language }),
      visible: handle.visible,
      inputs: handle.inputValues(),
    }));
  };
  return {
    supported: chartOf() !== undefined,
    async native(): Promise<readonly NativeIndicatorMeta[]> {
      const chart = chartOf();
      if (chart === undefined) return [];
      const entries = await chart.availableNativeIndicators();
      return entries.map((entry) => ({
        type: entry.type,
        title: entry.title,
        supported: entry.supported,
        present: entry.present,
        ...(entry.multiInstance === undefined ? {} : { multiInstance: entry.multiInstance }),
        ...(entry.beta === undefined ? {} : { beta: entry.beta }),
        inputs: entry.inputs ?? options.inputsOf?.(entry.type) ?? [],
      }));
    },
    handles,
    async add(input: IndicatorAddInput): Promise<string> {
      const chart = chartOf();
      if (chart === undefined) throw new Error('当前图表不可用');
      const before = new Set(chart.indicators().map((handle) => handle.id));
      if (input.kind === 'native') {
        if (options.addNative !== undefined) options.addNative(input.type, input.inputs === undefined ? undefined : { ...input.inputs });
        else chart.addNativeIndicator(input.type, input.inputs === undefined ? undefined : { inputs: { ...input.inputs } });
        await Promise.resolve();
        const after = chart.indicators();
        const added = after.find((handle) => !before.has(handle.id) && handle.nativeType === input.type);
        const handle = added ?? after.find((candidate) => candidate.nativeType === input.type);
        if (handle === undefined) throw new Error('指标添加后没有拿到 handle');
        return handle.id;
      }
      if (options.allowScripts !== true || options.addScript === undefined) {
        throw new Error('当前图表不支持脚本指标');
      }
      options.addScript({ id: input.id, title: input.title, script: input.script });
      await Promise.resolve();
      await Promise.resolve();
      const after = chart.indicators();
      const sameId = after.find((handle) => handle.id === input.id);
      const added = sameId ?? after.find((handle) => !before.has(handle.id) && handle.nativeType === undefined);
      if (added === undefined) throw new Error('脚本添加后没有拿到 handle');
      return added.id;
    },
    remove(handleId: string): void {
      const chart = chartOf();
      chart?.indicators().find((handle) => handle.id === handleId)?.remove();
    },
    ...(chartOf()?.openSettings === undefined
      ? {}
      : { openSettings: (handleId: string) => { chartOf()?.openSettings?.(handleId); } }),
  };
}
