// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * spot / perp 三个模拟盘执行器共享的**纯函数**：标的拼法、价格取用与精度取整。
 * 订单生命週期（挂单/条件单/撮合）在 `binance-paper-orders.ts`。
 *
 * 账户数学、手续费、保证金、资金费**不共享**：spot 是 quote cash + 多头，
 * perp 是 wallet + 有符号持仓 + 保证金，两者的费用模型也不同。共享这些纯函数
 * 只是为了「同一根 bar 的穿越规则、同一个 tick/step 取整」不各写一份而漂移。
 *
 * @module dsh-invest-provider-binance/host/binance-paper-shared
 */

import type { OrderIntent, PaperInstrument } from 'dsh-invest';
import type { SymbolFilters } from './binance-rest.ts';

/** 内部 `BTCUSDT` → 界面/台账的 `BTC/USDT`；与线上快照同一写法。 */
export function paperInstrumentIdOf(symbol: string): string {
  for (const quote of ['USDT', 'USDC', 'BUSD', 'USD']) {
    if (symbol.length > quote.length && symbol.endsWith(quote)) {
      return `${symbol.slice(0, symbol.length - quote.length)}/${quote}`;
    }
  }
  return symbol;
}

/** 把字符串形式的过滤器折成有限数；坏值当没有。 */
function filterNumber(value: string | number | undefined): number | undefined {
  const parsed = typeof value === 'number' ? value : value === undefined ? Number.NaN : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

/**
 * `exchangeInfo` 过滤器 → paper 的 `PaperInstrument`。
 *
 * 与 live 同一个来源：step/tick/minQty/minNotional/contractSize 不再依赖湖里
 * 下载过的 `instrument.json`。没有可用字段时返回 undefined，由执行器回退旧路径。
 * @param filters - `exchangeInfo` 解析结果。
 * @returns paper 执行器需要的规格；一个字段都没有时 undefined。
 */
export function paperInstrumentOfFilters(filters: SymbolFilters): PaperInstrument | undefined {
  const tickSize = filterNumber(filters.tickSize);
  const stepSize = filterNumber(filters.stepSize) ?? filterNumber(filters.marketStepSize);
  const minQty = filters.minQty ?? filters.marketMinQty;
  const instrument: PaperInstrument = {
    ...(tickSize === undefined ? {} : { tickSize }),
    ...(stepSize === undefined ? {} : { stepSize }),
    ...(minQty === undefined || !(minQty > 0) ? {} : { minQty }),
    ...(filters.minNotional === undefined || !(filters.minNotional > 0) ? {} : { minNotional: filters.minNotional }),
    ...(filters.contractSize === undefined || !(filters.contractSize > 0) ? {} : { contractSize: filters.contractSize }),
  };
  return Object.keys(instrument).length === 0 ? undefined : instrument;
}

/** 从 `intent` 取名义成交价；市价用参考价，限价用限价。 */
export function paperPriceOf(intent: OrderIntent): number {
  return intent.type === 'limit' ? intent.limitPrice : intent.referencePrice;
}

/** 按 tick 取整；没有精度约束时原样返回。 */
export function paperRoundPrice(price: number, instrument: PaperInstrument | undefined): number {
  const tick = instrument?.tickSize;
  if (tick === undefined || !Number.isFinite(tick) || tick <= 0) return price;
  return Number((Math.round(price / tick) * tick).toFixed(12));
}

/** 按 step 向下取整：宁可少买，不能报一个交易所会拒的数量。 */
export function paperFloorQty(qty: number, instrument: PaperInstrument | undefined): number {
  const step = instrument?.stepSize;
  if (step === undefined || !Number.isFinite(step) || step <= 0) return qty;
  return Number((Math.floor(qty / step + 1e-9) * step).toFixed(12));
}

/**
 * 没有线上 bar 时，这张单还能不能按意图价成交。
 *
 * 有 bar 时成交价来自市场（`matchPaperOrder`）；没有 bar 时任何「成交」都只能
 * 拿委托里的价格，那就不是市场价了：
 *
 * - **平仓单**（`reduceOnly`）永远放行：止损/强平链路不能因为上游抖动被卡死。
 * - **市价单**用 `referencePrice` 兜底：它是下单时的市场观测值，不是用户填的
 *   限价；只要 > 0，调用方已经校验过。
 * - **限价单**（含 IOC/FOK）拒绝：限价是 agent 自己填的价，按它成交等于把
 *   委托价当成市场价，账面直接失真。
 *
 * 只用于「会立即成交」的分支。条件单与只做 maker 的限价单会先转挂单，没有
 * bar 也不产生成交，不需要这条判据。
 * @param intent - 订单意图。
 * @returns 允许按意图价兜底成交时为 true。
 */
export function paperCanFillWithoutBar(intent: OrderIntent): boolean {
  return intent.reduceOnly === true || intent.type === 'market';
}

/**
 * 把数量/价格收敛到 instrument 的约束；太低时返回 `order-too-small`。
 *
 * 这一步对 spot 与 perp 是同一套（交易所过滤器本来就同形），但费用与保证金
 * 仍在各自执行器里算。
 */
export function paperSizeOrder(
  instrument: PaperInstrument | undefined,
  qty: number,
  price: number,
): { readonly qty: number; readonly price: number } | { readonly error: string } {
  const roundedPrice = paperRoundPrice(price, instrument);
  const roundedQty = paperFloorQty(qty, instrument);
  if (!Number.isFinite(roundedQty) || roundedQty <= 0) return { error: 'order-too-small' };
  if (instrument?.minQty !== undefined && roundedQty < instrument.minQty) return { error: 'order-too-small' };
  if (instrument?.minNotional !== undefined && roundedQty * (instrument.contractSize ?? roundedPrice) < instrument.minNotional) return { error: 'order-too-small' };
  return { qty: roundedQty, price: roundedPrice };
}
