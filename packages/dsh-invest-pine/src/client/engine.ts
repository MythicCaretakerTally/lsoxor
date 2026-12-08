// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 客户端指标引擎适配器:把 Pine 接到图表的 `ScriptingEngine` 端口,同时提供批处理
 * `run`(宿主动作与测试用同一条路径)。
 *
 * `velaEngine()` 的返回值是 `unknown`:契约刻意不让核心认识 Vela,核心只把它原样
 * 交给 `vela-controller`。
 *
 * @module dsh-invest-pine/client/engine
 */

import type { IndicatorBar, IndicatorOutput, IndicatorEngine } from 'dsh-invest';
import { assertNotAborted, runPine, type RunPineOptions } from '../shared/run.ts';

/** 批处理执行体(默认 `runPine`;用例注入替身)。 */
export interface PineRuntime {
  run(
    script: string,
    bars: readonly IndicatorBar[],
    opts?: RunPineOptions,
  ): Promise<IndicatorOutput>;
}

/** 客户端指标引擎的构造选项。 */
export interface PineEngineOptions {
  /** `false` 跳过 Worker,直接用主线程实现。 */
  worker?: boolean;
  /**
   * Worker 可用性探测(测试注入)。
   *
   * 默认探测见 `defaultWorkerAvailable`。它必须存在的原因是 **vela-pinets 的构造器
   * 不创建 Worker** —— 它在第一次 `post()` 时才 spawn,所以 `try { new PineWorkerEngine() }`
   * 永远抓不到 CSP/Blob 的失败。要真的回退,必须在选择路径之前先探一次。
   */
  workerAvailable?: () => boolean;
  /** 批处理执行体。 */
  runtime?: PineRuntime;
  /**
   * Vela 引擎加载器(测试注入;缺省动态 import `@luxalgo/vela-pinets`)。
   *
   * 默认必须**惰性**:这个包在模块顶层 import Vela 会抢在核心 workspace 之前注入
   * 样式,界面会塌成未排版的一堆工具条。延迟到第一次 `prepare` 时再加载。
   */
  load?: (worker: boolean) => Promise<VelaEngineLike>;
  /**
   * Vela 引擎工厂。参数为 `true` 表示要 Worker 版本,`false` 表示主线程版本。
   *
   * 形状是 `(worker: boolean) => unknown` 而不是两个工厂:回退路径要能复用同一个
   * 构造决策(Worker 不可用时退回主线程),注入点只有一个。
   */
  vela?: (worker: boolean) => unknown;
}

/** Vela `ScriptingEngine` 的最小切面(只用到这三个成员)。 */
export interface VelaEngineLike {
  readonly prepare: (source: string, instanceId: string) => Promise<unknown>;
  readonly execute: (req: unknown, handlers: unknown) => unknown;
}

/** 默认加载:动态 import,避免模块求值时就注入 Vela 的全局样式。 */
async function defaultLoad(worker: boolean): Promise<VelaEngineLike> {
  const mod = await import('@luxalgo/vela-pinets');
  const engine = worker ? new mod.PineWorkerEngine() : new mod.PineEngine();
  return engine as unknown as VelaEngineLike;
}

/**
 * 惰性 Vela 引擎:构造只建壳,第一次 `prepare` 才加载实际的 PineEngine。
 *
 * Vela 的调用顺序是 `prepare(...)` → `execute(...)`,所以 `execute` 看到的一定是
 * 已加载的实例;若调用方跳过 `prepare`,`execute` 会明确报错,不会静默空跑。
 * @param worker - 是否 Worker 版本。
 * @param load - 加载器。
 * @returns `ScriptingEngine` 形状的惰性对象。
 */
function createLazyVela(worker: boolean, load: (worker: boolean) => Promise<VelaEngineLike>): unknown {
  let real: VelaEngineLike | undefined;
  let loading: Promise<VelaEngineLike> | undefined;
  const ensure = (): Promise<VelaEngineLike> => {
    loading ??= load(worker).then((engine) => {
      real = engine;
      return engine;
    });
    return loading;
  };
  return {
    language: 'pine',
    capabilities: { streaming: true, visibleRange: true, inputs: true, props: true },
    async prepare(source: string, instanceId: string): Promise<unknown> {
      return (await ensure()).prepare(source, instanceId);
    },
    execute(req: unknown, handlers: unknown): unknown {
      if (real === undefined) throw new Error('Pine 引擎尚未 prepare;Vela 会先 prepare 再 execute。');
      return real.execute(req, handlers);
    },
  };
}

/**
 * 默认的 Worker 可用性探测。
 *
 * 只创建一个空 Blob URL 并立刻 `terminate()`:不 spawn 实际的 pine worker,也不
 * 执行任何脚本。CSP 禁 `blob:`、宿主没有 `Worker`/`Blob`,都会在这里失败 —— 这正是
 * 我们要提前知道的。对象 URL 无论如何都撤销(成功或失败都撤销)。
 * @returns 是否可以用 Worker。
 */
function defaultWorkerAvailable(): boolean {
  if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return false;
  }
  let url: string | undefined;
  try {
    url = URL.createObjectURL(new Blob([''], { type: 'text/javascript' }));
    const probe = new Worker(url);
    probe.terminate();
    return true;
  } catch {
    return false;
  } finally {
    if (url !== undefined) URL.revokeObjectURL(url);
  }
}

/** 默认工厂:Worker 优先;实际的 Vela 引擎在第一次 prepare 时才加载。 */
function defaultVela(worker: boolean, load: (worker: boolean) => Promise<VelaEngineLike>): unknown {
  return createLazyVela(worker, load);
}

/**
 * 造一个客户端 Pine 引擎。
 * @param options - 构造选项。
 * @returns 注册进 `investIndicatorEngines` 的指标引擎。
 */
export function createPineEngine(options: PineEngineOptions = {}): IndicatorEngine {
  const runtime = options.runtime ?? { run: runPine };
  const createVela = options.vela ?? ((worker: boolean) => defaultVela(worker, options.load ?? defaultLoad));
  const workerAvailable = options.workerAvailable ?? defaultWorkerAvailable;
  let vela: unknown;
  let built = false;

  /** Worker 路径不可用时的一句诊断(每个引擎最多一次,由 `built` 保证)。 */
  function warnFallback(reason: string): void {
    console.warn(`[dsh-invest-pine] Worker 路径不可用,退回主线程 PineEngine:${reason}`);
  }

  /**
   * 懒构造 Vela 引擎,Worker 不可用时退回主线程。
   *
   * 两步都要:先探测 Worker 能力(构造不 spawn,只有探测能提前发现 CSP/Blob 问题),
   * 再兜住构造本身抛出的意外。
   */
  function buildVela(): unknown {
    if (options.worker === false) return createVela(false);
    if (!workerAvailable()) {
      warnFallback('Worker/Blob/URL 不可用');
      return createVela(false);
    }
    try {
      return createVela(true);
    } catch (error) {
      warnFallback(`PineWorkerEngine 构造失败:${String(error)}`);
      return createVela(false);
    }
  }

  return {
    language: 'pine',
    side: 'client',
    capabilities: {
      incremental: true,
      visibleRange: true,
      inputs: true,
    },
    // async:同步抛出的中止错误也要以 rejected promise 的形态出现 ——
    // `IndicatorEngine.run` 的契约是 Promise,调用方不需要再包一层 try。
    async run(script, bars, opts) {
      assertNotAborted(opts?.signal);
      return runtime.run(script, bars, opts);
    },
    velaEngine() {
      if (!built) {
        // 先置位:即使构造最终抛错,第二次调用也不再探测/再告警(M1)。
        built = true;
        vela = buildVela();
      }
      return vela;
    },
  };
}
