// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 指标引擎注册表(双半共享)。
 *
 * 复用 `shared/registry` 而不是另造一个 `Map`:同 id 抛错、disposer 身份检查、
 * 订阅者隔离这三条纪律在那边已经固化成原语了。
 *
 * **id 就是语言**:注册表不引入第二个身份。加一个 `name` 字段会让「按名字查」与
 * 「按语言查」两种口径共存,而 `investIndicatorEngines.get('pine')` 只该有一个答案。
 * 这条纪律也决定了它只承载指标引擎 —— 回测引擎另有 `investBacktestEngines`。
 *
 * @module dsh-invest/shared/indicator/registry
 */

import type { IndicatorEngineInfo, IndicatorEngine } from './engine.ts';
import { createRegistry, type Registry } from '../registry.ts';

/** 指标引擎注册表的读侧 —— 图表适配器与 `list_actions` 只读这里。 */
export interface IndicatorEngineRegistry {
  /**
   * 注册一个指标引擎。
   * @param engine - 指标引擎(语言即 id)。
   * @returns 幂等 disposer。
   */
  register(engine: IndicatorEngine): () => void;
  /** 按语言取引擎(含执行体)。 */
  get(language: string): IndicatorEngine | undefined;
  /** 全部引擎的元数据,注册顺序。 */
  list(): readonly IndicatorEngineInfo[];
  /** 订阅注册/注销。 */
  subscribe(listener: () => void): () => void;
}

/** 通用注册表要求带稳定 `id`。 */
interface Entry {
  readonly id: string;
  readonly engine: IndicatorEngine;
}

/**
 * 造一个指标引擎注册表。
 * @param warn - 诊断出口(订阅者抛错时用)。
 * @returns 注册表。
 */
export function createIndicatorEngineRegistry(
  warn: (message: string) => void = () => {},
): IndicatorEngineRegistry {
  const registry: Registry<Entry> = createRegistry<Entry>('指标引擎', warn);
  return {
    register(engine) {
      return registry.register({ id: engine.language, engine });
    },
    get(language) {
      return registry.get(language)?.engine;
    },
    // 逐项投影而不是把引擎摊出去:`run` 与 `velaEngine` 既不可序列化,
    // 也不该穿过服务面(子插件拿到的清单要能直接进 JSON 响应)。
    list() {
      return registry.list().map(({ engine }) => ({
        language: engine.language,
        side: engine.side,
        incremental: engine.capabilities.incremental,
      }));
    },
    subscribe: registry.subscribe,
  };
}
