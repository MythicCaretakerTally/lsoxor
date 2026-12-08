// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Binance 接线的身份与出厂参数。
 *
 * 字符串同时出现在三处:注册表 id、`/data/:venue/bars` 的 venue、图表标的
 * `BINANCE` 的 provider 段。只留一份字面量。
 *
 * 合并身份之后只剩两个源 id:合并后的 `binance` 与独立上游的 `binance-testnet`。
 *
 * @module dsh-invest-provider-binance/shared/descriptor
 */

import type { ExecutionMode, MarketKey } from 'dsh-invest';
import { executorIdOf } from 'dsh-invest/identity';
import { INVERSE_MARKET, LINEAR_MARKET, SPOT_MARKET } from './market.ts';

/** 插件名(宿主 loader 诊断用)。 */
export const PLUGIN_NAME = 'dsh-invest-provider-binance';

/** 公开行情默认 origin(Binance 官方给的公共数据镜像)。 */
export const SPOT_DATA_BASE = 'https://data-api.binance.vision';

/** Spot 测试网 origin。 */
export const SPOT_TESTNET_BASE = 'https://testnet.binance.vision';

/** USDⓈ-M 永续 origin。 */
export const FUTURES_BASE = 'https://fapi.binance.com';

/** COIN-M 反向永续 origin（`dapi`）。 */
export const COINM_BASE = 'https://dapi.binance.com';

/** 交易所适配器 id。 */
export const EXCHANGE_ID = 'binance';

/** 源 id：合并后的主身份 + 独立的测试网。 */
export const SOURCE_IDS = {
  main: 'binance',
  testnet: 'binance-testnet',
} as const;

/** 执行切面覆盖的市场；顺序与 manifest 的 markets 一致。 */
export const EXECUTION_MARKETS = [SPOT_MARKET, LINEAR_MARKET, INVERSE_MARKET] as const;

/** 所有市场都支持的模式。 */
export const EXECUTION_MODES: readonly ExecutionMode[] = ['paper', 'testnet', 'live'];

/** 某个市场真正支持的模式：现货、USDⓈ-M 与 COIN-M 都有本地模拟盘。 */
export function binanceModesFor(market: MarketKey): readonly ExecutionMode[] {
  void market;
  return EXECUTION_MODES;
}

/** 模式 × 市场 → 执行器 id（manifest 投影与 adapter.executorIds 的唯一来源）。 */
export function binanceExecutorId(mode: ExecutionMode, market: MarketKey): string {
  return executorIdOf(mode, 'binance', market);
}

/**
 * adapter 声明会创建的全部执行器 id。
 *
 * 从市场与 {@link binanceModesFor} 派生，而不是手抄一份顺序表：两份清单一旦漂移，
 * 交易账户页就会出现点不动的条目（或漏掉能创建的条目）。
 * @returns 先按模式、再按市场展开（与运行期的 mode-major 投影一致）。
 */
export function binanceExecutorIds(): string[] {
  return EXECUTION_MODES.flatMap((mode) => EXECUTION_MARKETS
    .filter((market) => binanceModesFor(market).includes(mode))
    .map((market) => binanceExecutorId(mode, market)));
}
