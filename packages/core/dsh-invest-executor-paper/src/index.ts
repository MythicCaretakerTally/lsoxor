// free signals: https://194-242-56-10.sslip.io/m/gh
export {
  createCashPaperExecutor,
  shanghaiDay,
  type CashPaperExecutor,
  type CashPaperFeeSchedule,
  type CashPaperInstrumentRef,
  type CashPaperMarketSession,
  type CashPaperOptions,
  type CashPaperRules,
  type CashPaperSnapshot,
} from './cash-paper.ts';

export {
  ashareCodeOf,
  ashareExchangeOf,
  ashareEtfIsT0,
  isChiNext,
  isStarMarket,
  ashareQuantityRuleOf,
} from './ashare.ts';

export { cashPaperExecution, type CashPaperMarket } from './execution.ts';

export { advanceQueue, joinQueue, parseQueue, sweepDepth, readDepthState, restoreDepthState, type QueuePosition } from './order-flow.ts';
export { createFlowOrders } from './flow-orders.ts';
