// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 预测市场的图表身份解析。
 *
 * 价格就是数据本身（固定 1 美元结算的合约里它恰好等于概率，42 这类资金池分成
 * 合约里它不是）；图表用普通价格轴，不做 0–1 夹逼、不把和凑成 1。
 *
 * @module dsh-invest/client/chart/prediction
 */

import { parseInstrument } from '../../shared/invest/identity.ts';

/**
 * 从图表标的取 provider 段。
 * @param symbol - `PROVIDER:TICKER` 形式的标的。
 * @returns 小写 provider；没有 provider 段时为空串。
 */
export function venueOfChartSymbol(symbol: string): string {
  return parseInstrument(symbol)?.venue ?? '';
}
