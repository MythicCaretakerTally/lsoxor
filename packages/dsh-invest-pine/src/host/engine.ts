/**
 * 宿主批量引擎:Node 侧没有图表,只提供 `run`(没有 `velaEngine`)。
 *
 * 与客户端半共用 `shared/run.ts` —— 两半的脚本语义必须一致,否则「同一个脚本在
 * 回测和图表上结果不同」会成为最难解释的一类 bug。
 *
 * @module dsh-invest-pine/host/engine
 */

import type { IndicatorEngine } from 'dsh-invest';
import { runPine } from '../shared/run.ts';

/**
 * 造一个宿主 Pine 引擎。
 * @returns 注册进宿主 `investIndicatorEngines` 的指标引擎。
 */
export function createHostPineEngine(): IndicatorEngine {
  return {
    language: 'pine',
    side: 'host',
    capabilities: {
      incremental: false,
      visibleRange: false,
      inputs: true,
    },
    run(script, bars, opts) {
      return runPine(script, bars, opts);
    },
  };
}
