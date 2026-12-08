// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 身份模型的纯值入口（`dsh-invest/identity`）。
 *
 * provider 只允许 `import type` 核心；身份是唯一例外：`marketKey()` 必须只有
 * 一处拼法，而 provider 又确实需要生成市场键。这个入口因此不含任何运行时依赖，
 * 只 re-export 纯函数与类型（身份、执行器 id、报价比较键）。
 *
 * @module dsh-invest/identity
 */

export {
  EXECUTION_MODES,
  executorIdOf,
  isExecutionMode,
} from './shared/trading/executor-id.ts';
export { instrumentKeyOf } from './shared/trading/types.ts';
export {
  MARKET_FAMILIES,
  instrumentRefKey,
  instrumentSymbolOf,
  marketKey,
  marketKeyOf,
  marketOfKey,
  parseInstrument,
  parseInstrumentRef,
  splitTickerMarket,
  velaSymbolOf,
  venueId,
} from './shared/invest/identity.ts';
export type {
  Adjust,
  ContractSpec,
  InstrumentParts,
  InstrumentRef,
  MarketFamily,
  MarketIdentity,
  MarketKey,
  SeriesKey,
  SeriesKind,
  VenueId,
} from './shared/invest/identity.ts';
