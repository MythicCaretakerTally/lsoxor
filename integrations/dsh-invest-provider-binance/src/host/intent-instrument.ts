// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 订单意图里的标的身份。
 *
 * 只读结构化 `intent.instrument`（venue/ticker/market 分开）；旧 `instrumentId`
 * 不再参与推导 —— 缺结构化身份就是坏参数。paper 与 live 适配器共用这一份 —— 币安
 * 的交易面写法（ccxt 的 `BTC/USD:BTC`、DAPI 的 `BTCUSD_PERP`）带冒号，各写一份
 * 切法迟早漂移。
 *
 * @module dsh-invest-provider-binance/host/intent-instrument
 */

import type { OrderIntent } from 'dsh-invest';

/**
 * 意图的 venue 段。
 * @param intent - 订单意图。
 * @returns 小写 venue。
 */
export function intentVenueOf(intent: OrderIntent): string {
  return intent.instrument.venue.toLowerCase();
}

/**
 * 意图的源侧 ticker（裸写法）。
 * @param intent - 订单意图。
 * @returns 源侧 ticker。
 */
export function intentTickerOf(intent: OrderIntent): string {
  return intent.instrument.ticker;
}
