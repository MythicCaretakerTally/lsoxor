// free signals: https://194-242-56-10.sslip.io/m/gh
import type { InstrumentRef } from 'dsh-invest-executor-session-projection';

/** 一个仓位在给定标记价下的估值输入；数量带符号，空头为负。 */
export interface PositionValuationInput {
  readonly instrument: Pick<InstrumentRef, 'market'>;
  readonly qty: number;
  readonly avg: number;
  readonly mark: number;
  readonly notional?: number;
  readonly leverage?: number;
  /** 场所给出的仓位保证金，按结算币；缺省按名义价值 / 杠杆推导。 */
  readonly margin?: number;
}

/** 估值口径：未实现盈亏、名义价值、保证金和保证金收益率。 */
export interface PositionValuation {
  readonly unrealizedPnl?: number;
  readonly notional?: number;
  readonly margin?: number;
  /** 未实现盈亏 / 保证金，带方向。 */
  readonly marginReturn?: number;
}

function finite(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) ? value : undefined;
}

/** 币本位反向永续：数量是张数，名义价值是报价币面值。 */
export function isInverseInstrument(instrument: Pick<InstrumentRef, 'market'>): boolean {
  return instrument.market?.startsWith('inverse-') === true;
}

/** 给定标记价的未实现盈亏；做空由有符号数量表达。 */
export function positionUnrealizedOf(input: PositionValuationInput): number | undefined {
  const qty = finite(input.qty);
  const avg = finite(input.avg);
  const mark = finite(input.mark);
  if (qty === undefined || avg === undefined || mark === undefined || qty === 0 || avg <= 0 || mark <= 0) {
    return undefined;
  }
  if (!isInverseInstrument(input.instrument)) return qty * (mark - avg);
  const notional = finite(input.notional);
  if (notional === undefined || notional === 0) return undefined;
  return Math.sign(qty) * Math.abs(notional) * (1 / avg - 1 / mark);
}

/** 保证金使用结算币；线性合约按名义价值 / 杠杆，反向合约的币本位保证金再除以标记价。 */
export function positionValuationOf(input: PositionValuationInput): PositionValuation {
  const qty = finite(input.qty);
  const avg = finite(input.avg);
  const mark = finite(input.mark);
  if (qty === undefined || avg === undefined || mark === undefined || qty === 0 || avg <= 0 || mark <= 0) {
    return {};
  }
  const inverse = isInverseInstrument(input.instrument);
  const notional = finite(input.notional) ?? (inverse ? undefined : qty * mark);
  const unrealizedPnl = positionUnrealizedOf({ ...input, ...(notional === undefined ? {} : { notional }) });
  const leverage = finite(input.leverage);
  let margin = finite(input.margin);
  if (margin === undefined && leverage !== undefined && leverage > 0 && notional !== undefined && notional !== 0) {
    margin = inverse ? Math.abs(notional) / (mark * leverage) : Math.abs(notional) / leverage;
  }
  if (margin !== undefined && margin <= 0) margin = undefined;
  return {
    ...(unrealizedPnl === undefined ? {} : { unrealizedPnl }),
    ...(notional === undefined ? {} : { notional }),
    ...(margin === undefined ? {} : { margin }),
    ...(unrealizedPnl === undefined || margin === undefined ? {} : { marginReturn: unrealizedPnl / margin }),
  };
}
