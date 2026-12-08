// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Futu OpenD 原生交易：交易协议编解码 + `TradingExecutor`。
 *
 * 只走本机 OpenD 的 WebSocket（无运行期依赖、无 API Key）。`testnet` 对应
 * `TrdEnv_Simulate=0`，`live` 对应 `TrdEnv_Real=1`。账户解锁由用户在 OpenD 里
 * 完成——这里**不保存交易密码，也不调用 `Trd_UnlockTrade`**。
 *
 * 核心的交易账户只有 `id` / `label` / `market` 等通用字段。适配器为每个
 * `TrdAcc × trdMarketAuthList` 生成一张账户卡，并把选择写进 `TradingAccount.market`
 * 的 `hk-<accID>` / `us-<accID>` / `cn-<accID>` token；没有 token 的手工账户用
 * 凭据里的 `accId` / `trdMarket`，两者都没有时按 `Trd_GetAccList` 自动选。
 *
 * @module dsh-invest-provider-futu/host/trade
 */

import type {
  CredentialField,
  CredentialTarget,
  ExecutionMode,
  HoldingView,
  OrderForm,
  OrderIntent,
  OrderModification,
  OrderStatusView,
  OrderType,
  ProviderCredentials,
  RestingOrder,
  TradingAccount,
  TradingExecutor,
} from 'dsh-invest';

type OrderSide = OrderIntent['side'];
type OrderEntryType = NonNullable<RestingOrder['entryType']>;
type TimeInForce = NonNullable<OrderIntent['timeInForce']>;
import {
  CMD_GET_ACC_LIST,
  CMD_GET_FUNDS,
  CMD_GET_HISTORY_ORDER_FILL_LIST,
  CMD_GET_ORDER_FILL_LIST,
  CMD_GET_ORDER_FEE,
  CMD_GET_HISTORY_ORDER_LIST,
  CMD_GET_ORDER_LIST,
  CMD_GET_POSITION_LIST,
  CMD_MODIFY_ORDER,
  CMD_PLACE_ORDER,
  CMD_SUB_ACC_PUSH,
  CMD_UPDATE_ORDER,
  CMD_UPDATE_ORDER_FILL,
  DEFAULT_WS_URL,
  FUTU_CREDENTIAL_FIELDS,
  SOURCE_ID,
} from '../shared/descriptor.ts';
import { createFutuClient, FutuError, type FutuClient, type FutuPushFrame } from './client.ts';
import { Writer, allBytesOf, bytesField, doubleField, fieldsOf, numberField, textOf, uint64Field, type Field } from './proto.ts';
import { futuSymbolOf, type FutuMarket, type FutuSymbol } from './symbol.ts';
import { checkTrade, InvalidTrade, stockPreview } from './preflight.ts';
import { localTimeOf } from './time.ts';
import type { FutuOpenWebSocket } from './socket.ts';

/* ── 协议枚举（Trd_Common.proto） ─────────────────────────────────────── */

export const TRD_ENV = { testnet: 0, live: 1 } as const;
export const TRD_MARKET = { HK: 1, US: 2, CN: 3, HKCC: 4 } as const;

/** `TrdSecMarket`：A 股要区分沪深。 */
export const TRD_SEC_MARKET = { HK: 1, US: 2, SH: 31, SZ: 32 } as const;

export const FUTU_ORDER_TYPE = {
  Normal: 1,
  Market: 2,
  Stop: 10,
  StopLimit: 11,
  MarketifTouched: 12,
  LimitifTouched: 13,
  TrailingStop: 14,
  TrailingStopLimit: 15,
} as const;

export const FUTU_TIME_IN_FORCE = { DAY: 0, GTC: 1, IOC: 2, GTD: 3 } as const;
export const FUTU_TRAIL_TYPE = { Unknown: 0, Ratio: 1, Amount: 2 } as const;
export const FUTU_MODIFY_OP = { Unknown: 0, Normal: 1, Cancel: 2, Disable: 3, Enable: 4, Delete: 5 } as const;



/* ── 执行面错误（核心只认这五个码） ──────────────────────────────────── */

export type ExecutionErrorCode = 'unauthorized' | 'not-covered' | 'rejected' | 'venue-error' | 'unknown';

export class FutuExecutionError extends Error {
  readonly code: ExecutionErrorCode;

  constructor(code: ExecutionErrorCode, message: string) {
    super(message);
    this.name = 'FutuExecutionError';
    this.code = code;
  }
}

export function executionError(code: ExecutionErrorCode, message: string): FutuExecutionError {
  return new FutuExecutionError(code, message);
}

export class FutuProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FutuProtocolError';
  }
}

/** 解锁交易、登录过期、交易权限等都要让用户去 OpenD 处理。 */
export function isUnlockMessage(message: string): boolean {
  return /解锁|锁定|交易密码|未登录|登录失败|登录已过期|登录失效|无交易权限|没有交易权限|权限不足|账号.*冻结|account.*lock|unlock/i.test(message);
}

function mappedError(error: unknown, place = false): Error {
  if (error instanceof InvalidTrade) return executionError('rejected', error.message);
  if (error instanceof FutuExecutionError) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (isUnlockMessage(message)) return executionError('unauthorized', '请检查 OpenD 登录、交易解锁与账户权限');
  if (error instanceof FutuProtocolError) return executionError('venue-error', error.message);
  const reason = error instanceof FutuError ? 'OpenD 请求失败 (' + (error.errCode ?? error.retType ?? 'unknown') + ')' : 'OpenD 连接或数据异常';
  if (error instanceof FutuError) {
    if (error.notCovered) return executionError('not-covered', reason);
    if (place && (error.retType === -1 || error.retType === -500)) return executionError('rejected', reason);
    return executionError('venue-error', reason);
  }
  return executionError('venue-error', reason);
}

/* ── 账户 / 资金 / 持仓 / 订单行 ──────────────────────────────────────── */

export interface FutuAccount {
  readonly trdEnv: number;
  readonly accId: bigint;
  readonly trdMarkets: readonly number[];
  readonly accType?: number;
  readonly simAccType?: number;
  readonly accStatus?: number;
  readonly cardNum?: string;
  readonly uniCardNum?: string;
}

export interface FutuCashInfo {
  readonly currency?: number;
  readonly cash?: number;
  readonly availableBalance?: number;
  readonly netCashPower?: number;
}

export interface FutuFunds {
  readonly power?: number;
  readonly totalAssets: number;
  readonly cash: number;
  readonly marketVal?: number;
  readonly frozenCash?: number;
  readonly avlWithdrawalCash?: number;
  readonly currency?: number;
  readonly availableFunds?: number;
  readonly unrealizedPL?: number;
  readonly realizedPL?: number;
  readonly margin?: number;
  readonly maintenanceMargin?: number;
  readonly cashInfos: readonly FutuCashInfo[];
}

export interface FutuPosition {
  readonly positionId?: bigint;
  readonly positionSide?: number;
  readonly code: string;
  readonly name?: string;
  readonly qty: number;
  readonly canSellQty: number;
  readonly price: number;
  readonly costPrice?: number;
  readonly val: number;
  readonly plVal?: number;
  readonly secMarket?: number;
  readonly trdMarket?: number;
  readonly currency?: number;
  readonly dilutedCostPrice?: number;
  readonly averageCostPrice?: number;
  readonly tdBuyQty?: number;
}

export interface FutuOrder {
  readonly trdSide: number;
  readonly orderType: number;
  readonly orderStatus: number;
  readonly orderId: bigint;
  readonly orderIdEx?: string;
  readonly code: string;
  readonly name?: string;
  readonly qty: number;
  readonly price?: number;
  readonly createTime?: string;
  readonly updateTime?: string;
  readonly fillQty: number;
  readonly fillAvgPrice?: number;
  readonly lastErrMsg?: string;
  readonly secMarket?: number;
  readonly createTimestamp?: number;
  readonly updateTimestamp?: number;
  readonly remark?: string;
  readonly timeInForce?: number;
  readonly auxPrice?: number;
  readonly trailType?: number;
  readonly trailValue?: number;
  readonly trdMarket?: number;
}

export interface FutuOrderFill {
  readonly fillId: bigint;
  readonly orderId?: bigint;
  readonly orderIdEx?: string;
  readonly trdSide: number;
  readonly code: string;
  readonly qty: number;
  readonly price: number;
  readonly createTime?: string;
  readonly createTimestamp?: number;
  readonly secMarket?: number;
  readonly trdMarket?: number;
  readonly status?: number;
  readonly updateTimestamp?: number;
}

function numbersOf(fields: readonly Field[], field: number): number[] {
  return fields
    .filter((entry) => entry.field === field && entry.wire === 0)
    .map((entry) => (typeof entry.value === 'number' ? entry.value : Number.NaN))
    .filter((value) => Number.isFinite(value));
}

function suffixOfSecMarket(value: number | undefined): FutuMarket | undefined {
  if (value === TRD_SEC_MARKET.HK) return 'HK';
  if (value === TRD_SEC_MARKET.US) return 'US';
  if (value === TRD_SEC_MARKET.SH) return 'SH';
  if (value === TRD_SEC_MARKET.SZ) return 'SZ';
  return undefined;
}

function suffixOfTrdMarket(value: number | undefined, code: string): FutuMarket | undefined {
  if (value === TRD_MARKET.HK) return 'HK';
  if (value === TRD_MARKET.US) return 'US';
  if (value === TRD_MARKET.CN || value === TRD_MARKET.HKCC) return /^[69]/.test(code) ? 'SH' : 'SZ';
  return undefined;
}

function timezoneOfTrdMarket(value: number): string {
  if (value === TRD_MARKET.HK) return 'Asia/Hong_Kong';
  if (value === TRD_MARKET.US) return 'America/New_York';
  return 'Asia/Shanghai';
}

export function trdMarketOfSymbol(symbol: FutuSymbol): number {
  if (symbol.market === 'HK') return TRD_MARKET.HK;
  if (symbol.market === 'US') return TRD_MARKET.US;
  return TRD_MARKET.CN;
}

export function secMarketOfSymbol(symbol: FutuSymbol): number {
  if (symbol.market === 'HK') return TRD_SEC_MARKET.HK;
  if (symbol.market === 'US') return TRD_SEC_MARKET.US;
  return symbol.market === 'SH' ? TRD_SEC_MARKET.SH : TRD_SEC_MARKET.SZ;
}

export function trdEnvOfMode(mode: ExecutionMode): number {
  if (mode === 'testnet') return TRD_ENV.testnet;
  if (mode === 'live') return TRD_ENV.live;
  throw executionError('rejected', 'futu-native-executor-does-not-handle-paper');
}

/** Futu 要求港股代码 5 位、A 股 6 位（补前导零）；美股原样。 */
export function tradeCodeOf(symbol: FutuSymbol): string {
  if (symbol.market === 'HK' && /^\d+$/.test(symbol.code)) return symbol.code.padStart(5, '0');
  if ((symbol.market === 'SH' || symbol.market === 'SZ') && /^\d+$/.test(symbol.code)) return symbol.code.padStart(6, '0');
  return symbol.code;
}

export function parseTrdMarket(text: string | undefined): number | undefined {
  const value = text?.trim().toUpperCase();
  if (value === undefined || value === '') return undefined;
  if (value === 'HK' || value === '1') return TRD_MARKET.HK;
  if (value === 'US' || value === '2') return TRD_MARKET.US;
  if (value === 'HKCC' || value === '4') return TRD_MARKET.HKCC;
  if (value === 'CN' || value === '3') return TRD_MARKET.CN;
  return undefined;
}

/** 适配器账户卡写进 `TradingAccount.market` 的 token，例如 `hk-9012345`。 */
export function futuAccountMarketToken(trdMarket: number, accId: bigint): string {
  const prefix = trdMarket === TRD_MARKET.HK ? 'hk' : trdMarket === TRD_MARKET.US ? 'us' : trdMarket === TRD_MARKET.HKCC ? 'hkcc' : 'cn';
  return `${prefix}-${accId.toString()}`;
}

export function parseFutuAccountMarketToken(market: string | undefined): { readonly accId: bigint; readonly trdMarket: number } | undefined {
  if (market === undefined) return undefined;
  const match = /^(hk|us|cn|hkcc)-(\d+)$/i.exec(market.trim());
  if (match === null) return undefined;
  const prefix = match[1]!.toLowerCase();
  const trdMarket = prefix === 'hk' ? TRD_MARKET.HK : prefix === 'us' ? TRD_MARKET.US : prefix === 'hkcc' ? TRD_MARKET.HKCC : TRD_MARKET.CN;
  return { accId: BigInt(match[2]!), trdMarket };
}

function decodeTrdAcc(raw: Uint8Array): FutuAccount {
  const fields = fieldsOf(raw);
  const trdEnv = numberField(fields, 1);
  const accId = uint64Field(fields, 2);
  if (trdEnv === undefined || accId === undefined) throw new FutuProtocolError('TrdAcc 缺少 trdEnv / accID');
  const accType = numberField(fields, 4);
  const simAccType = numberField(fields, 7);
  const accStatus = numberField(fields, 9);
  const cardNum = textOf(bytesField(fields, 5));
  const uniCardNum = textOf(bytesField(fields, 8));
  return {
    trdEnv,
    accId,
    trdMarkets: numbersOf(fields, 3),
    ...(accType === undefined ? {} : { accType }),
    ...(simAccType === undefined ? {} : { simAccType }),
    ...(accStatus === undefined ? {} : { accStatus }),
    ...(cardNum === undefined ? {} : { cardNum }),
    ...(uniCardNum === undefined ? {} : { uniCardNum }),
  };
}

/** `Trd_GetAccList.Response` → 账户列表。 */
export function decodeAccListResponse(fields: readonly Field[]): readonly FutuAccount[] {
  const s2c = bytesField(fields, 4);
  if (s2c === undefined) throw new FutuProtocolError('Trd_GetAccList 响应缺少 s2c');
  return allBytesOf(fieldsOf(s2c), 1).map(decodeTrdAcc);
}

function decodeCashInfo(raw: Uint8Array): FutuCashInfo {
  const fields = fieldsOf(raw);
  const currency = numberField(fields, 1);
  const cash = doubleField(fields, 2);
  const availableBalance = doubleField(fields, 3);
  const netCashPower = doubleField(fields, 4);
  return {
    ...(currency === undefined ? {} : { currency }),
    ...(cash === undefined ? {} : { cash }),
    ...(availableBalance === undefined ? {} : { availableBalance }),
    ...(netCashPower === undefined ? {} : { netCashPower }),
  };
}

function decodeFunds(raw: Uint8Array): FutuFunds {
  const fields = fieldsOf(raw);
  const totalAssets = doubleField(fields, 2);
  const cash = doubleField(fields, 3);
  if (totalAssets === undefined || cash === undefined || !Number.isFinite(totalAssets) || !Number.isFinite(cash)) throw new FutuProtocolError('Funds 缺少 totalAssets / cash');
  const power = doubleField(fields, 1);
  const marketVal = doubleField(fields, 4);
  const frozenCash = doubleField(fields, 5);
  const avlWithdrawalCash = doubleField(fields, 7);
  const currency = numberField(fields, 8);
  const availableFunds = doubleField(fields, 9);
  const unrealizedPL = doubleField(fields, 10);
  const realizedPL = doubleField(fields, 11);
  const margin = doubleField(fields, 13);
  const maintenanceMargin = doubleField(fields, 14);
  const cashInfos = allBytesOf(fields, 15).map(decodeCashInfo);
  return {
    totalAssets,
    cash,
    ...(power === undefined ? {} : { power }),
    ...(marketVal === undefined ? {} : { marketVal }),
    ...(frozenCash === undefined ? {} : { frozenCash }),
    ...(avlWithdrawalCash === undefined ? {} : { avlWithdrawalCash }),
    ...(currency === undefined ? {} : { currency }),
    ...(availableFunds === undefined ? {} : { availableFunds }),
    ...(unrealizedPL === undefined ? {} : { unrealizedPL }),
    ...(realizedPL === undefined ? {} : { realizedPL }),
    ...(margin === undefined ? {} : { margin }),
    ...(maintenanceMargin === undefined ? {} : { maintenanceMargin }),
    cashInfos,
  };
}

/** `Trd_GetFunds.Response` → 主币种资金。多币种 `cashInfoList` 只取一项，不跨币种求和。 */
export function decodeFundsResponse(fields: readonly Field[]): FutuFunds {
  const s2c = bytesField(fields, 4);
  if (s2c === undefined) throw new FutuProtocolError('Trd_GetFunds 响应缺少 s2c');
  const raw = bytesField(fieldsOf(s2c), 2);
  if (raw === undefined) throw new FutuProtocolError('Trd_GetFunds 响应缺少 funds');
  return decodeFunds(raw);
}

function decodePosition(raw: Uint8Array): FutuPosition {
  const fields = fieldsOf(raw);
  const code = textOf(bytesField(fields, 3))?.trim();
  const qty = doubleField(fields, 5);
  if (code === undefined || code === '' || qty === undefined) throw new FutuProtocolError('Position 缺少 code / qty');
  const positionId = uint64Field(fields, 1);
  const positionSide = numberField(fields, 2);
  const name = textOf(bytesField(fields, 4));
  const canSellQty = doubleField(fields, 6);
  const price = doubleField(fields, 7);
  const costPrice = doubleField(fields, 8);
  const val = doubleField(fields, 9);
  if (val === undefined || price === undefined || canSellQty === undefined || (positionSide !== 0 && positionSide !== 1)
    || ![qty, canSellQty, price, val].every(Number.isFinite)) throw new FutuProtocolError('Position 缺少有效数量、方向、市值或价格');
  const plVal = doubleField(fields, 10);
  const secMarket = numberField(fields, 12);
  const trdMarket = numberField(fields, 31);
  const currency = numberField(fields, 30);
  const dilutedCostPrice = doubleField(fields, 32);
  const averageCostPrice = doubleField(fields, 33);
  const tdBuyQty = doubleField(fields, 24);
  return {
    code,
    qty,
    canSellQty,
    price,
    val,
    ...(positionId === undefined ? {} : { positionId }),
    ...(positionSide === undefined ? {} : { positionSide }),
    ...(name === undefined || name === '' ? {} : { name }),
    ...(costPrice === undefined ? {} : { costPrice }),
    ...(plVal === undefined ? {} : { plVal }),
    ...(secMarket === undefined ? {} : { secMarket }),
    ...(trdMarket === undefined ? {} : { trdMarket }),
    ...(currency === undefined ? {} : { currency }),
    ...(dilutedCostPrice === undefined ? {} : { dilutedCostPrice }),
    ...(averageCostPrice === undefined ? {} : { averageCostPrice }),
    ...(tdBuyQty === undefined ? {} : { tdBuyQty }),
  };
}

/** `Trd_GetPositionList.Response` → 持仓列表。 */
export function decodePositionListResponse(fields: readonly Field[]): readonly FutuPosition[] {
  const s2c = bytesField(fields, 4);
  if (s2c === undefined) throw new FutuProtocolError('Trd_GetPositionList 响应缺少 s2c');
  return allBytesOf(fieldsOf(s2c), 2).map(decodePosition);
}

function decodeOrder(raw: Uint8Array): FutuOrder {
  const fields = fieldsOf(raw);
  const orderId = uint64Field(fields, 4);
  const trdSide = numberField(fields, 1);
  const orderType = numberField(fields, 2);
  const orderStatus = numberField(fields, 3);
  const code = textOf(bytesField(fields, 6))?.trim();
  const qty = doubleField(fields, 8);
  if (orderId === undefined || trdSide === undefined || orderType === undefined || orderStatus === undefined
    || code === undefined || code === '' || qty === undefined) {
    throw new FutuProtocolError('Order 缺少必填字段');
  }
  const orderIdEx = textOf(bytesField(fields, 5));
  const name = textOf(bytesField(fields, 7));
  const price = doubleField(fields, 9);
  const createTime = textOf(bytesField(fields, 10));
  const updateTime = textOf(bytesField(fields, 11));
  const fillQty = doubleField(fields, 12) ?? 0;
  const fillAvgPrice = doubleField(fields, 13);
  const lastErrMsg = textOf(bytesField(fields, 14));
  const secMarket = numberField(fields, 15);
  const createTimestamp = doubleField(fields, 16);
  const updateTimestamp = doubleField(fields, 17);
  const remark = textOf(bytesField(fields, 18));
  const timeInForce = numberField(fields, 19);
  const auxPrice = doubleField(fields, 21);
  const trailType = numberField(fields, 22);
  const trailValue = doubleField(fields, 23);
  const trdMarket = numberField(fields, 26);
  return {
    trdSide,
    orderType,
    orderStatus,
    orderId,
    code,
    qty,
    fillQty,
    ...(orderIdEx === undefined ? {} : { orderIdEx }),
    ...(name === undefined || name === '' ? {} : { name }),
    ...(price === undefined ? {} : { price }),
    ...(createTime === undefined ? {} : { createTime }),
    ...(updateTime === undefined ? {} : { updateTime }),
    ...(fillAvgPrice === undefined ? {} : { fillAvgPrice }),
    ...(lastErrMsg === undefined ? {} : { lastErrMsg }),
    ...(secMarket === undefined ? {} : { secMarket }),
    ...(createTimestamp === undefined ? {} : { createTimestamp }),
    ...(updateTimestamp === undefined ? {} : { updateTimestamp }),
    ...(remark === undefined ? {} : { remark }),
    ...(timeInForce === undefined ? {} : { timeInForce }),
    ...(auxPrice === undefined ? {} : { auxPrice }),
    ...(trailType === undefined ? {} : { trailType }),
    ...(trailValue === undefined ? {} : { trailValue }),
    ...(trdMarket === undefined ? {} : { trdMarket }),
  };
}

/** 单条 `Trd_Common.Order`。 */
export function decodeOrderFields(raw: Uint8Array): FutuOrder {
  return decodeOrder(raw);
}

/** `Trd_GetOrderList` / history 的 Response → 订单列表。 */
export function decodeOrderListResponse(fields: readonly Field[]): readonly FutuOrder[] {
  const s2c = bytesField(fields, 4);
  if (s2c === undefined) throw new FutuProtocolError('Trd_GetOrderList 响应缺少 s2c');
  return allBytesOf(fieldsOf(s2c), 2).map(decodeOrder);
}

function decodeOrderFill(raw: Uint8Array): FutuOrderFill {
  const fields = fieldsOf(raw);
  const fillId = uint64Field(fields, 2);
  const trdSide = numberField(fields, 1);
  const code = textOf(bytesField(fields, 6))?.trim();
  const qty = doubleField(fields, 8);
  const price = doubleField(fields, 9);
  if (fillId === undefined || trdSide === undefined || code === undefined || code === '' || qty === undefined || price === undefined) {
    throw new FutuProtocolError('OrderFill 缺少必填字段');
  }
  const orderId = uint64Field(fields, 4);
  const orderIdEx = textOf(bytesField(fields, 5));
  const createTime = textOf(bytesField(fields, 10));
  const secMarket = numberField(fields, 13);
  const createTimestamp = doubleField(fields, 14);
  const status = numberField(fields, 16);
  const updateTimestamp = doubleField(fields, 15);
  const trdMarket = numberField(fields, 17);
  return {
    fillId,
    trdSide,
    code,
    qty,
    price,
    ...(orderId === undefined ? {} : { orderId }),
    ...(orderIdEx === undefined ? {} : { orderIdEx }),
    ...(createTime === undefined ? {} : { createTime }),
    ...(secMarket === undefined ? {} : { secMarket }),
    ...(createTimestamp === undefined ? {} : { createTimestamp }),
    ...(status === undefined ? {} : { status }),
    ...(updateTimestamp === undefined ? {} : { updateTimestamp }),
    ...(trdMarket === undefined ? {} : { trdMarket }),
  };
}

/** 推送 `Trd_UpdateOrder`（cmd 2208）里的 Order。 */
export function updateOrderOf(fields: readonly Field[]): FutuOrder | undefined {
  const s2c = bytesField(fields, 4);
  if (s2c === undefined) return undefined;
  const raw = bytesField(fieldsOf(s2c), 2);
  if (raw === undefined) return undefined;
  try { return decodeOrder(raw); } catch { return undefined; }
}

/** 推送 `Trd_UpdateOrderFill`（cmd 2218）里的 OrderFill。 */
export function updateOrderFillOf(fields: readonly Field[]): FutuOrderFill | undefined {
  const s2c = bytesField(fields, 4);
  if (s2c === undefined) return undefined;
  const raw = bytesField(fieldsOf(s2c), 2);
  if (raw === undefined) return undefined;
  try { return decodeOrderFill(raw); } catch { return undefined; }
}

/** Futu OrderStatus → 核心 `OrderStatusView.status`。认不出的不猜成交。 */
export function orderStatusOf(value: number): OrderStatusView['status'] {
  switch (value) {
    case 0: // Unsubmitted
    case 1: // WaitingSubmit
    case 2: // Submitting
    case 5: // Submitted
      return 'open';
    case 3: // SubmitFailed
    case 21: // Failed
      return 'rejected';
    case 4: // TimeOut
    case -1: // Unknown
    case 24: // FillCancelled
      return 'unknown';
    case 10: // Filled_Part
    case 12: // Cancelling_Part
      return 'partial';
    case 11: // Filled_All
      return 'filled';
    case 13: // Cancelling_All
      return 'open';
    case 14: // Cancelled_Part
    case 15: // Cancelled_All
    case 23: // Deleted
      return 'canceled';
    case 22: // Disabled
      return 'expired';
    default:
      return 'unknown';
  }
}

export function isTerminalStatus(status: OrderStatusView['status']): boolean {
  return status === 'filled' || status === 'canceled' || status === 'expired' || status === 'rejected';
}

function sideOfTrdSide(value: number): OrderSide | undefined {
  if (value === 1 || value === 4) return 'buy';
  if (value === 2 || value === 3) return 'sell';
  return undefined;
}

function millisOf(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return undefined;
  return Math.round(value < 1e12 ? value * 1000 : value);
}

function filledNotionalOf(order: FutuOrder): number {
  if (!Number.isFinite(order.fillQty) || order.fillQty < 0 || order.fillQty > order.qty
    || (order.orderStatus === 11 && order.fillQty !== order.qty)
    || ([10, 12, 14].includes(order.orderStatus) && order.fillQty === 0)) throw new FutuProtocolError('委托累计成交数量不完整');
  if (order.fillQty === 0) return 0;
  const price = order.fillAvgPrice;
  if (price === undefined || price <= 0 || !Number.isFinite(order.fillQty * price)) throw new FutuProtocolError('缺少成交均价');
  return order.fillQty * price;
}

export function orderStatusViewOf(order: FutuOrder): OrderStatusView {
  return {
    status: orderStatusOf(order.orderStatus),
    filledQty: order.fillQty,
    filledNotional: filledNotionalOf(order),
    venueOrderId: order.orderId.toString(),
  };
}

/** 订单代码 + secMarket/trdMarket → 行情侧的 `700.HK` / `AAPL.US` 写法。 */
export function tickerOfOrder(order: FutuOrder, fallbackTrdMarket?: number): string | undefined {
  const suffix = suffixOfSecMarket(order.secMarket)
    ?? suffixOfTrdMarket(order.trdMarket ?? fallbackTrdMarket, order.code);
  return suffix === undefined ? undefined : `${order.code}.${suffix}`;
}

export function tickerOfPosition(position: FutuPosition, fallbackTrdMarket?: number): string | undefined {
  const suffix = suffixOfSecMarket(position.secMarket)
    ?? suffixOfTrdMarket(position.trdMarket ?? fallbackTrdMarket, position.code);
  return suffix === undefined ? undefined : `${position.code}.${suffix}`;
}

/** 核心挂单行（`OpenOrderView` 的运行时约定：`id` / `clientOrderId` 两个 id 都要带）。 */
export function openOrderRowOf(order: FutuOrder, fallbackTrdMarket?: number): Record<string, unknown> | undefined {
  const status = orderStatusOf(order.orderStatus);
  if (isTerminalStatus(status)) return undefined;
  const side = sideOfTrdSide(order.trdSide);
  const ticker = tickerOfOrder(order, fallbackTrdMarket);
  const marketOrder = order.orderType === FUTU_ORDER_TYPE.Market
    || order.orderType === FUTU_ORDER_TYPE.Stop
    || order.orderType === FUTU_ORDER_TYPE.MarketifTouched
    || order.orderType === FUTU_ORDER_TYPE.TrailingStop;
  const venueOrderId = order.orderId.toString();
  const clientOrderId = order.remark !== undefined && order.remark !== '' ? order.remark : venueOrderId;
  return {
    clientOrderId,
    id: venueOrderId,
    venueOrderId,
    ...(ticker === undefined ? {} : { instrument: { venue: SOURCE_ID, ticker, market: 'stock' } }),
    ...(side === undefined ? {} : { side }),
    qty: order.qty,
    ...(order.price === undefined ? {} : { price: order.price }),
    filledQty: order.fillQty,
    status,
    type: (marketOrder ? 'market' : 'limit') satisfies OrderType,
    ...(order.auxPrice === undefined ? {} : { triggerPrice: order.auxPrice }),
  };
}

/* ── 请求编码 ─────────────────────────────────────────────────────────── */

export interface FutuTrdHeader {
  readonly trdEnv: number;
  readonly accId: bigint;
  readonly trdMarket: number;
}

function matchesHeader(fields: readonly Field[], selection: FutuTrdHeader): boolean {
  const s2c = bytesField(fields, 4);
  const raw = s2c && bytesField(fieldsOf(s2c), 1);
  if (!raw) return false;
  const header = fieldsOf(raw);
  return numberField(header, 1) === selection.trdEnv && uint64Field(header, 2) === selection.accId
    && numberField(header, 3) === selection.trdMarket;
}

async function writeRequest(client: FutuClient, cmd: number, body: Uint8Array, selection: Selection) {
  try {
    const fields = await client.request(cmd, body);
    if (!matchesHeader(fields, selection)) throw executionError('unknown', 'futu-write-header-mismatch');
    return fields;
  } catch (error) {
    if (error instanceof FutuError && (error.retType === -1 || error.retType === -500)) throw error;
    throw executionError('unknown', 'futu-write-unconfirmed');
  }
}

export function encodeTrdHeader(header: FutuTrdHeader): Uint8Array {
  return new Writer().int(1, header.trdEnv).int(2, header.accId).int(3, header.trdMarket).finish();
}

/** `Common.PacketID`：connID 来自 InitConnect，serialNo 每条连接从 1 递增。 */
export function encodePacketId(packet: { readonly connId: bigint; readonly serialNo: number }): Uint8Array {
  return new Writer().int(1, packet.connId).int(2, packet.serialNo).finish();
}

export function encodeGetAccListC2S(): Uint8Array {
  // OpenSecTradeContext 请求证券账户及综合账户。
  return new Writer().int(1, 0).int(2, 1).int(3, 1).finish();
}

export function encodeSubAccPushC2S(accIds: readonly bigint[]): Uint8Array {
  const writer = new Writer();
  for (const accId of accIds) writer.int(1, accId);
  return writer.finish();
}

export function encodeHeaderRequest(header: FutuTrdHeader): Uint8Array {
  return new Writer().bytes(1, encodeTrdHeader(header)).finish();
}

export function encodeHistoryOrderListC2S(header: FutuTrdHeader, beginTime: string, endTime: string): Uint8Array {
  const filter = new Writer().string(3, beginTime).string(4, endTime).finish();
  return new Writer().bytes(1, encodeTrdHeader(header)).bytes(2, filter).finish();
}

export interface FutuPlaceOrderInput {
  readonly packet: { readonly connId: bigint; readonly serialNo: number };
  readonly header: FutuTrdHeader;
  readonly side: OrderSide;
  readonly orderType: number;
  readonly code: string;
  readonly qty: number;
  readonly price?: number;
  readonly secMarket?: number;
  readonly session?: number;
  readonly remark?: string;
  readonly timeInForce?: number;
  readonly auxPrice?: number;
  readonly trailType?: number;
  readonly trailValue?: number;
}

/** `Trd_PlaceOrder.C2S`；field 1 必须是 PacketID。 */
export function encodePlaceOrderC2S(input: FutuPlaceOrderInput): Uint8Array {
  const writer = new Writer()
    .bytes(1, encodePacketId(input.packet))
    .bytes(2, encodeTrdHeader(input.header))
    .int(3, input.side === 'buy' ? 1 : 2)
    .int(4, input.orderType)
    .string(5, input.code)
    .double(6, input.qty);
  if (input.price !== undefined) writer.double(7, input.price);
  if (input.secMarket !== undefined) writer.int(10, input.secMarket);
  if (input.remark !== undefined) writer.string(11, input.remark);
  if (input.timeInForce !== undefined) writer.int(12, input.timeInForce);
  if (input.auxPrice !== undefined) writer.double(14, input.auxPrice);
  if (input.trailType !== undefined) writer.int(15, input.trailType);
  if (input.trailValue !== undefined) writer.double(16, input.trailValue);
  if (input.session !== undefined) writer.int(18, input.session);
  return writer.finish();
}

/** `Trd_ModifyOrder.C2S`；field 1 必须是 PacketID。 */
export function encodeModifyOrderC2S(input: {
  readonly packet: { readonly connId: bigint; readonly serialNo: number };
  readonly header: FutuTrdHeader;
  readonly orderId: bigint;
  readonly modifyOrderOp: number;
  readonly qty?: number;
  readonly price?: number;
  readonly auxPrice?: number;
}): Uint8Array {
  const writer = new Writer()
    .bytes(1, encodePacketId(input.packet))
    .bytes(2, encodeTrdHeader(input.header))
    .int(3, input.orderId)
    .int(4, input.modifyOrderOp);
  if (input.qty !== undefined) writer.double(8, input.qty);
  if (input.price !== undefined) writer.double(9, input.price);
  if (input.auxPrice !== undefined) writer.double(12, input.auxPrice);
  return writer.finish();
}

/* ── 订单意图 → Futu 订单类型 ─────────────────────────────────────────── */

function hasStop(intent: OrderIntent): boolean {
  return Number.isFinite(intent.stopPrice) && (intent.stopPrice ?? 0) > 0;
}

export function entryTypeOfIntent(intent: OrderIntent): OrderEntryType {
  if (intent.trailingStop !== undefined) return 'trailing-stop';
  const conditional = hasStop(intent);
  if (intent.type === 'market') {
    if (!conditional) return 'market';
    return intent.stopKind === 'take-profit' ? 'take-profit-market' : 'stop-market';
  }
  if (!conditional) return 'limit';
  return intent.stopKind === 'take-profit' ? 'take-profit-limit' : 'stop-limit';
}

export function orderTypeOfIntent(intent: OrderIntent): number {
  if (intent.trailingStop !== undefined) {
    return intent.type === 'limit' ? FUTU_ORDER_TYPE.TrailingStopLimit : FUTU_ORDER_TYPE.TrailingStop;
  }
  if (!hasStop(intent)) {
    return intent.type === 'limit' ? FUTU_ORDER_TYPE.Normal : FUTU_ORDER_TYPE.Market;
  }
  if (intent.stopKind === 'take-profit') {
    return intent.type === 'limit' ? FUTU_ORDER_TYPE.LimitifTouched : FUTU_ORDER_TYPE.MarketifTouched;
  }
  return intent.type === 'limit' ? FUTU_ORDER_TYPE.StopLimit : FUTU_ORDER_TYPE.Stop;
}

export function timeInForceOfIntent(intent: OrderIntent): number {
  const value: TimeInForce | undefined = intent.timeInForce;
  if (value === undefined) return FUTU_TIME_IN_FORCE.DAY;
  if (value === 'GTC') return FUTU_TIME_IN_FORCE.GTC;
  throw executionError('rejected', `futu-order-time-in-force-unsupported: ${String(value)}`);
}

/** 本地 clientOrderId → remark（≤64 **字节**，不截断：超长直接拒单，避免对不上账）。 */
export function remarkOf(clientOrderId: string): string {
  if (clientOrderId === '') throw executionError('rejected', 'futu-client-order-id-empty');
  if (new TextEncoder().encode(clientOrderId).length > 64) {
    throw executionError('rejected', 'futu-client-order-id-too-long: remark is limited to 64 bytes');
  }
  return clientOrderId;
}

/* ── 账户选择 ─────────────────────────────────────────────────────────── */

interface Selection {
  readonly trdEnv: number;
  readonly trdMarket: number;
  readonly accId: bigint;
}

/** A 股模拟与实盘使用不同的权限。实盘经北向通，不能使用 CN 模拟账户。 */
export function stockMarketAllowed(env: number, market: number): boolean {
  return market === TRD_MARKET.HK || market === TRD_MARKET.US
    || market === (env === TRD_ENV.live ? TRD_MARKET.HKCC : TRD_MARKET.CN);
}

export function stockAccountActive(account: Pick<FutuAccount, 'trdEnv' | 'simAccType' | 'accStatus'>): boolean {
  if (account.accStatus !== undefined && account.accStatus !== 0) return false;
  return account.trdEnv === TRD_ENV.live || account.simAccType === undefined
    || account.simAccType === 1 || account.simAccType === 4;
}

function tradingMarket(mode: ExecutionMode, symbol: FutuSymbol): number {
  const market = trdMarketOfSymbol(symbol);
  return market === TRD_MARKET.CN && mode === 'live' ? TRD_MARKET.HKCC : market;
}

/** 每次连接重读权限。不能默认选中多个候选中的某一个。 */
async function selectionOf(
  client: FutuClient,
  account: TradingAccount,
  credentials: Readonly<Record<string, string>> | undefined,
  tickerMarket?: number,
): Promise<Selection> {
  const trdEnv = trdEnvOfMode(account.mode);
  const token = parseFutuAccountMarketToken(account.market);
  if (account.market && !token && account.market !== 'stock') throw executionError('unauthorized', 'futu-invalid-account-token');
  const credentialAcc = textOrUndefined(credentials?.['accId']);
  const rawMarket = textOrUndefined(credentials?.['trdMarket']);
  const credentialMarket = parseTrdMarket(rawMarket);
  if (rawMarket && credentialMarket === undefined) throw executionError('unauthorized', 'futu-invalid-trading-market');
  const wanted = token?.trdMarket ?? credentialMarket ?? tickerMarket;
  const acc = token?.accId.toString() ?? credentialAcc;
  if ((tickerMarket && tickerMarket !== wanted) || (credentialMarket && credentialMarket !== wanted)
    || (credentialAcc && credentialAcc !== acc)) throw executionError('not-covered', 'futu-account-market-mismatch');
  const accounts = decodeAccListResponse(await client.request(CMD_GET_ACC_LIST, encodeGetAccListC2S()));
  const candidates: Selection[] = [];
  for (const row of accounts) {
    if (row.trdEnv !== trdEnv || !stockAccountActive(row) || row.accId <= 0n) continue;
    if (acc && acc !== row.accId.toString()) continue;
    for (const trdMarket of new Set(row.trdMarkets)) {
      if ((wanted && trdMarket !== wanted) || !stockMarketAllowed(trdEnv, trdMarket)) continue;
      candidates.push({ trdEnv, trdMarket, accId: row.accId });
    }
  }
  if (candidates.length !== 1) throw executionError('unauthorized', candidates.length
    ? 'OpenD 有多个交易账户或市场，请指定账户及市场' : 'OpenD 交易账户不可用，请检查账户状态与市场权限');
  return candidates[0]!;
}

/* ── 执行器 ───────────────────────────────────────────────────────────── */

export interface FutuExecutorOptions {
  readonly id: string;
  readonly mode: ExecutionMode;
  readonly venue?: string;
  readonly credentials?: ProviderCredentials;
  readonly openWebSocket: FutuOpenWebSocket;
  readonly url?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly now?: () => number;
  readonly clientId?: string;
  readonly requestTimeoutMs?: number;
  readonly watchBackoff?: { readonly baseMs?: number; readonly maxMs?: number };
  readonly historyLookbackDays?: number;
}

function textOrUndefined(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === '' ? undefined : trimmed;
}

function serializeAccount(account: FutuAccount): Record<string, unknown> {
  return {
    trdEnv: account.trdEnv,
    accId: account.accId.toString(),
    trdMarketAuthList: [...account.trdMarkets],
    ...(account.accType === undefined ? {} : { accType: account.accType }),
    ...(account.simAccType === undefined ? {} : { simAccType: account.simAccType }),
    ...(account.accStatus === undefined ? {} : { accStatus: account.accStatus }),
  };
}

export { serializeAccount as serializeFutuAccount };

/** 原生执行器；账户参数决定 env / accID / trdMarket（见文件头）。 */
export interface FutuTradingExecutor extends TradingExecutor {
  /** 仅在实盘存在。保留上游成交状态，撤销或更正的成交不得二次记账。 */
  listFills?(account: TradingAccount, range?: { from: number; to: number }): Promise<readonly FutuOrderFill[]>;
}

export function createFutuExecutor(options: FutuExecutorOptions): FutuTradingExecutor {
  const now = options.now ?? (() => Date.now());
  const env = options.env ?? process.env;
  const venue = options.venue ?? SOURCE_ID;
  const mode = options.mode;
  trdEnvOfMode(mode);
  const watchBaseMs = Math.max(1, options.watchBackoff?.baseMs ?? 1_000);
  const watchMaxMs = Math.max(watchBaseMs, options.watchBackoff?.maxMs ?? 30_000);
  const historyLookbackDays = options.historyLookbackDays ?? 90;
  const submitted = new Set<string>();
  const scoped = (selection: Selection, key: string) =>
    [selection.trdEnv, selection.accId, selection.trdMarket, key].join(':');
  const clientOrderIds = new Map<string, string>();

  const readCredentials = async (account: TradingAccount): Promise<Readonly<Record<string, string>> | undefined> => {
    if (account.mode !== mode || account.executorId !== options.id) throw executionError('unauthorized', 'futu-executor-mismatch');
    if (options.credentials === undefined) return undefined;
    const target: CredentialTarget = {
      id: account.id,
      mode: account.mode,
      ...(account.connectionId === undefined ? {} : { connectionId: account.connectionId }),
    };
    return await options.credentials.read(target);
  };

  const urlOf = (credentials: Readonly<Record<string, string>> | undefined): string =>
    textOrUndefined(credentials?.['opendUrl']) ?? textOrUndefined(options.url) ?? textOrUndefined(env['FUTU_OPEND_URL']) ?? DEFAULT_WS_URL;

  const makeClient = (credentials: Readonly<Record<string, string>> | undefined): FutuClient =>
    createFutuClient({
      openWebSocket: options.openWebSocket,
      url: urlOf(credentials),
      clientId: options.clientId ?? 'dsh-invest-futu',
      ...(options.requestTimeoutMs === undefined ? {} : { requestTimeoutMs: options.requestTimeoutMs }),
    });

  const withClient = async <T>(
    account: TradingAccount,
    fn: (client: FutuClient, credentials: Readonly<Record<string, string>> | undefined) => Promise<T>,
  ): Promise<T> => {
    const credentials = await readCredentials(account);
    const client = makeClient(credentials);
    try {
      return await fn(client, credentials);
    } finally {
      client.close();
    }
  };

  const remember = (selection: Selection, venueId: string, remark?: string): void => {
    if (!remark) return;
    const key = scoped(selection, venueId);
    if (clientOrderIds.size >= 4096) clientOrderIds.delete(clientOrderIds.keys().next().value!);
    clientOrderIds.set(key, remark);
  };

  const readTrade = async (client: FutuClient, selection: Selection, cmd: number, body: Uint8Array) => {
    const fields = await client.request(cmd, body);
    if (!bytesField(fields, 4)) throw new FutuProtocolError('OpenD 响应缺少 s2c');
    if (!matchesHeader(fields, selection)) throw new FutuProtocolError('OpenD 响应账户或环境不一致');
    return fields;
  };

  const listFills = async (account: TradingAccount, range?: { from: number; to: number }) => {
    if (range && (!Number.isSafeInteger(range.from) || !Number.isSafeInteger(range.to)
      || range.from < 0 || range.from > range.to || range.to - range.from > 90 * 86_400_000)) {
      throw executionError('rejected', 'futu-fill-window-invalid');
    }
    try {
      return await withClient(account, async (client, credentials) => {
        const selection = await selectionOf(client, account, credentials);
        const zone = timezoneOfTrdMarket(selection.trdMarket);
        const response = range
          ? await readTrade(client, selection, CMD_GET_HISTORY_ORDER_FILL_LIST,
            encodeHistoryOrderListC2S(selection, localTimeOf(range.from, zone), localTimeOf(range.to, zone)))
          : await readTrade(client, selection, CMD_GET_ORDER_FILL_LIST, encodeHeaderRequest(selection));
        const unique = new Map<bigint, FutuOrderFill>();
        for (const raw of allBytesOf(fieldsOf(bytesField(response, 4)!), 2)) {
          const fill = decodeOrderFill(raw);
          if (!Number.isFinite(fill.qty * fill.price) || fill.qty <= 0 || fill.price <= 0) throw new FutuProtocolError('成交数量或价格无效');
          const previous = unique.get(fill.fillId);
          if (!previous || (fill.updateTimestamp ?? 0) > (previous.updateTimestamp ?? 0)) unique.set(fill.fillId, fill);
        }
        return [...unique.values()];
      });
    } catch (error) {
      throw mappedError(error);
    }
  };

  const statusWithFees = async (client: FutuClient, selection: Selection, order: FutuOrder): Promise<OrderStatusView> => {
    const view = orderStatusViewOf(order);
    if (mode !== 'live' || !order.orderIdEx || view.filledQty <= 0) return view;
    const query = new Writer().bytes(1, encodeTrdHeader(selection)).string(2, order.orderIdEx).finish();
    try {
      const fields = await readTrade(client, selection, CMD_GET_ORDER_FEE, query);
      for (const raw of allBytesOf(fieldsOf(bytesField(fields, 4)!), 2)) {
        const fee = fieldsOf(raw);
        if (textOf(bytesField(fee, 1)) !== order.orderIdEx) continue;
        const amount = doubleField(fee, 2);
        if (amount !== undefined && Number.isFinite(amount) && amount >= 0) return { ...view, feeNotional: amount };
      }
    } catch (error) {
      // 费用可能尚未结算或被限流。保留已确认的成交事实，费用缺席，绝不补零。
      if (error instanceof FutuProtocolError) throw error;
    }
    return view;
  };

  const todayOrders = async (client: FutuClient, selection: Selection): Promise<readonly FutuOrder[]> => {
    const header: FutuTrdHeader = { trdEnv: selection.trdEnv, accId: selection.accId, trdMarket: selection.trdMarket };
    return decodeOrderListResponse(await readTrade(client, selection, CMD_GET_ORDER_LIST, encodeHeaderRequest(header)));
  };

  const historyOrders = async (client: FutuClient, selection: Selection): Promise<readonly FutuOrder[]> => {
    const header: FutuTrdHeader = { trdEnv: selection.trdEnv, accId: selection.accId, trdMarket: selection.trdMarket };
    const to = now();
    const from = to - historyLookbackDays * 86_400_000;
    const zone = timezoneOfTrdMarket(selection.trdMarket);
    return decodeOrderListResponse(await readTrade(client, selection,
      CMD_GET_HISTORY_ORDER_LIST,
      encodeHistoryOrderListC2S(header, localTimeOf(from, zone), localTimeOf(to, zone)),
    ));
  };

  const findOrder = (orders: readonly FutuOrder[], venueOrderId: string | undefined, clientOrderId: string | undefined): FutuOrder | undefined => {
    // 已知上游号时不能回退到同名 remark，重复备注也不能随意选第一单。
    const matches = orders.filter((one) => venueOrderId
      ? one.orderId.toString() === venueOrderId || one.orderIdEx === venueOrderId
      : clientOrderId && (one.remark === clientOrderId || (!one.remark && one.orderId.toString() === clientOrderId)));
    if (matches.length > 1) throw executionError('unknown', 'futu-order-ambiguous');
    const found = matches[0];
    if (found?.remark && clientOrderId && found.remark !== clientOrderId && clientOrderId !== found.orderId.toString()) {
      throw executionError('unknown', 'futu-order-id-conflict');
    }
    return found;
  };

  const mapHoldings = (positions: readonly FutuPosition[], trdMarket: number): HoldingView[] => {
    const holdings: HoldingView[] = [];
    for (const position of positions) {
      if (!Number.isFinite(position.qty) || position.qty === 0) continue;
      const ticker = tickerOfPosition(position, trdMarket);
      if (ticker === undefined) continue;
      const avgPrice = position.averageCostPrice ?? position.dilutedCostPrice ?? position.costPrice;
      if (avgPrice === undefined || !Number.isFinite(avgPrice)) throw new FutuProtocolError('Position 缺少有效成本价');
      const markPrice = position.price;
      // 核心用 (mark - avg) * qty 算浮盈，空仓必须带符号：Futu 的 positionSide=1
      // 是 Short，qty 本身仍是正数。
      const signedQty = position.positionSide === 1 ? -Math.abs(position.qty) : Math.abs(position.qty);
      const notional = Math.abs(position.val);
      holdings.push({
        instrument: { venue, ticker, market: 'stock' },
        qty: signedQty,
        avgPrice,
        markPrice,
        notional,
        sellableQty: Math.abs(position.canSellQty),
        ...(position.tdBuyQty === undefined ? {} : { todayQty: position.tdBuyQty }),
      });
    }
    return holdings;
  };

  const probe = async (account: TradingAccount): Promise<{ state: 'connected' | 'unauthorized' | 'unreachable'; message?: string }> => {
    let client: FutuClient | undefined;
    try {
      const credentials = await readCredentials(account);
      client = makeClient(credentials);
      await selectionOf(client, account, credentials);
      return { state: 'connected' };
    } catch (error) {
      const problem = mappedError(error);
      return { state: problem instanceof FutuExecutionError && problem.code === 'unauthorized' ? 'unauthorized' : 'unreachable', message: problem.message };
    } finally {
      client?.close();
    }
  };

  /** 逐笔 2208/2218 推送 → 核心的粗粒度刷新事件。 */
  const pushEventsOf = (selection: Selection, seen: Set<string>, frame: FutuPushFrame, onEvent: (event: { kind: 'order' | 'account'; at: number; clientOrderId?: string }) => void): void => {
    if (numberField(frame.fields, 1) !== 0 || !matchesHeader(frame.fields, selection)) return;
    const repeated = (key: string) => {
      if (seen.has(key)) return true;
      if (seen.size >= 1024) seen.delete(seen.values().next().value!);
      seen.add(key);
      return false;
    };
    if (frame.cmd === CMD_UPDATE_ORDER) {
      const order = updateOrderOf(frame.fields);
      if (order === undefined) return;
      if (repeated(['order', order.orderId, order.updateTimestamp, order.updateTime, order.orderStatus, order.fillQty, order.qty, order.price].join(':'))) return;
      remember(selection, order.orderId.toString(), order.remark);
      const at = millisOf(order.updateTimestamp ?? order.createTimestamp) ?? now();
      const clientOrderId = order.remark !== undefined && order.remark !== '' ? order.remark : clientOrderIds.get(scoped(selection, order.orderId.toString()));
      onEvent({ kind: 'order', at, ...(clientOrderId === undefined ? {} : { clientOrderId }) });
      return;
    }
    if (frame.cmd === CMD_UPDATE_ORDER_FILL) {
      const fill = updateOrderFillOf(frame.fields);
      if (fill === undefined || repeated(['fill', fill.fillId, fill.status, fill.qty, fill.price].join(':'))) return;
      const at = millisOf(fill.createTimestamp) ?? now();
      const clientOrderId = fill.orderId === undefined ? undefined : clientOrderIds.get(scoped(selection, fill.orderId.toString()));
      onEvent({ kind: 'order', at, ...(clientOrderId === undefined ? {} : { clientOrderId }) });
    }
  };

  return {
    id: options.id,
    modes: [mode],
    mode,
    venue,
    marketType: 'stock',
    market: 'spot',
    accountKind: 'cash',
    supportsLeverage: false,
    supportsShort: false,
    supportsTpSl: mode === 'live',
    postOnly: false,
    orderTypes: ['limit', 'market'],
    orderEntryTypes: mode === 'live'
      ? ['limit', 'market', 'stop-limit', 'stop-market', 'take-profit-limit', 'take-profit-market', 'trailing-stop']
      : ['limit', 'market'],
    timeInForces: mode === 'live' ? ['GTC'] : [],
    credentialFields: FUTU_CREDENTIAL_FIELDS as readonly CredentialField[],
    ...(options.credentials === undefined ? {} : { credentials: options.credentials }),
    description: { zh: '富途 OpenD 原生交易（模拟/实盘）', en: 'Futu OpenD native trading (simulated/live)' },

    async orderForm(input): Promise<OrderForm> {
      const symbol = futuSymbolOf(input.ticker);
      if (symbol === undefined) throw executionError('not-covered', `futu-instrument-invalid: ${input.ticker}`);
      const currency = symbol.market === 'HK' ? 'HKD' : symbol.market === 'US' ? 'USD' : 'CNY';
      const token = parseFutuAccountMarketToken(input.account.market);
      if (input.account.mode !== mode || input.account.executorId !== options.id
        || (token && token.trdMarket !== tradingMarket(mode, symbol))) throw executionError('not-covered', 'futu-account-market-mismatch');
      const mainland = symbol.market === 'SH' || symbol.market === 'SZ';
      const advanced = mode === 'live' && !mainland;
      const sessions = advanced && symbol.market === 'US';
      const entries: OrderForm['entries'][number][] = [{
        type: 'limit',
        fields: sessions ? ['price', 'session'] : ['price'],
        ...(sessions ? { sessions: [
          { value: 'RTH', label: { zh: '常规时段', en: 'Regular hours' } },
          { value: 'ETH', label: { zh: '含盘前盘后', en: 'Extended hours' } },
        ] } : {}),
      }];
      if (mode === 'testnet' || advanced) entries.push({ type: 'market', reference: 'last', fields: [] });
      if (advanced) entries.push(
        { type: 'stop-limit', fields: ['price', 'triggerPrice'] },
        { type: 'stop-market', fields: ['triggerPrice'], reference: 'last' },
        { type: 'take-profit-limit', fields: ['price', 'triggerPrice'] },
        { type: 'take-profit-market', fields: ['triggerPrice'], reference: 'last' },
        { type: 'trailing-stop', fields: ['trailingPercent'], reference: 'last' },
      );
      return {
        currency, entries,
        quantity: { unit: 'share', minQty: 1, step: 1 },
        price: {},
        feeds: ['book', 'ticker'],
        hints: [
          mode === 'live'
            ? { zh: 'OpenD 实盘。请在本机解锁交易。', en: 'OpenD live. Unlock trading locally.' }
            : { zh: 'OpenD 模拟账户', en: 'OpenD simulated account' },
          { zh: '当日有效。按股填写，提交时核对整手与现金额度。', en: 'Day orders. Enter shares. Board lots and cash limits are checked on submission.' },
        ],
      };
    },

    async previewOrder(intent: OrderIntent) {
      return stockPreview(intent, mode);
    },

    probe,
    ...(mode === 'live' ? { listFills } : {}),

    /** 与 probe 同一口径的连通性对账；对账流程只读账户，不发单。 */
    async reconcile(account: TradingAccount): Promise<{ ok: boolean; message?: string }> {
      const state = await probe(account);
      if (state.state === 'connected') return { ok: true };
      return { ok: false, ...(state.message === undefined ? {} : { message: state.message }) };
    },

    async place(intent: OrderIntent, account: TradingAccount): Promise<unknown> {
      try {
        if (intent.accountId !== account.id || intent.instrument.venue !== venue || (intent.instrument.market && intent.instrument.market !== 'stock')) {
          throw executionError('unauthorized', 'futu-order-account-mismatch');
        }
        return await withClient(account, async (client, credentials) => {
          const { price, issues } = stockPreview(intent, mode);
          if (issues?.length) throw executionError('rejected', issues.join(', '));
          const symbol = futuSymbolOf(intent.instrument.ticker);
          if (symbol === undefined) throw executionError('not-covered', `futu-instrument-invalid: ${intent.instrument.ticker}`);
          const remark = remarkOf(intent.clientOrderId);
          const timeInForce = timeInForceOfIntent(intent);
          const trdMarket = tradingMarket(mode, symbol);
          const orderType = orderTypeOfIntent(intent);

          const selection = await selectionOf(client, account, credentials, trdMarket);
          const header: FutuTrdHeader = { trdEnv: selection.trdEnv, accId: selection.accId, trdMarket: selection.trdMarket };
          const key = scoped(selection, remark);
          if (submitted.has(key) || (await todayOrders(client, selection)).some((one) => one.remark === remark)) {
            throw executionError('unknown', 'futu-duplicate-order-reconcile');
          }
          const session = intent.session === 'ETH' ? 2 : intent.session === 'RTH' ? 1 : undefined;
          await checkTrade(client, {
            header: encodeTrdHeader(header), code: tradeCodeOf(symbol), quoteMarket: symbol.marketCode,
            secMarket: secMarketOfSymbol(symbol), orderType, side: intent.side, qty: intent.qty, price,
            marketOrder: intent.type === 'market',
            ...(intent.stopPrice === undefined ? {} : { trigger: intent.stopPrice }),
            ...(session === undefined ? {} : { session }),
          }, now);
          const packet = client.nextPacketId();
          if (!packet.connId) throw executionError('venue-error', 'futu-disconnected');
          const conditionalPrice = intent.stopPrice;
          const c2s = encodePlaceOrderC2S({
            packet,
            header,
            side: intent.side,
            orderType,
            code: tradeCodeOf(symbol),
            qty: intent.qty,
            ...(intent.type === 'limit' ? { price } : {}),
            ...(session === undefined ? {} : { session }),
            secMarket: secMarketOfSymbol(symbol),
            remark,
            timeInForce,
            ...(conditionalPrice === undefined ? {} : { auxPrice: conditionalPrice }),
            ...(intent.trailingStop === undefined ? {} : {
              trailType: FUTU_TRAIL_TYPE.Ratio,
              trailValue: intent.trailingStop.percent,
            }),
          });
          // 两个并发提交可能都通过了只读查重，写前再原子检查一次。
          if (submitted.has(key)) throw executionError('unknown', 'futu-duplicate-order-reconcile');
          if (submitted.size >= 4096) submitted.delete(submitted.values().next().value!);
          submitted.add(key);
          const response = await writeRequest(client, CMD_PLACE_ORDER, c2s, selection);
          const s2c = bytesField(response, 4);
          if (s2c === undefined) throw executionError('unknown', 'futu-place-missing-s2c');
          const s2cFields = fieldsOf(s2c);
          const orderId = uint64Field(s2cFields, 2);
          const orderIdEx = textOrUndefined(textOf(bytesField(s2cFields, 3)));
          const venueOrderId = orderId !== undefined && orderId > 0n ? orderId.toString() : orderIdEx;
          if (venueOrderId === undefined) throw executionError('unknown', 'futu-place-missing-order-id');
          remember(selection, venueOrderId, remark);
          return {
            resting: true,
            clientOrderId: intent.clientOrderId,
            accountId: account.id,
            instrument: intent.instrument,
            side: intent.side,
            type: intent.type,
            entryType: entryTypeOfIntent(intent),
            qty: intent.qty,
            price,
            ...(intent.stopPrice === undefined ? {} : { triggerPrice: intent.stopPrice }),
            ...(intent.timeInForce === undefined ? {} : { timeInForce: intent.timeInForce }),
            ...(intent.trailingStop === undefined ? {} : { trailingStop: intent.trailingStop }),
            filledQty: 0,
            venueOrderId,
            createdAt: now(),
          } satisfies RestingOrder;
        });
      } catch (error) {
        throw mappedError(error, true);
      }
    },

    async orderStatus(account: TradingAccount, order: RestingOrder): Promise<OrderStatusView> {
      if (order.accountId !== account.id || order.instrument.venue !== venue) throw executionError('unauthorized', 'futu-order-account-mismatch');
      try {
        return await withClient(account, async (client, credentials) => {
          const selection = await selectionOf(client, account, credentials);
          let found = findOrder(await todayOrders(client, selection), order.venueOrderId, order.clientOrderId);
          if (found === undefined) {
            found = findOrder(await historyOrders(client, selection), order.venueOrderId, order.clientOrderId);
          }
          if (found === undefined) {
            return {
              status: 'unknown',
              filledQty: order.filledQty,
              filledNotional: order.filledNotional ?? 0,
              ...(order.venueOrderId === undefined ? {} : { venueOrderId: order.venueOrderId }),
            };
          }
          const symbol = futuSymbolOf(order.instrument.ticker);
          if (!symbol || tradeCodeOf(symbol) !== found.code || tradingMarket(mode, symbol) !== selection.trdMarket
            || sideOfTrdSide(found.trdSide) !== order.side || found.fillQty < order.filledQty) {
            throw executionError('unknown', 'futu-stale-or-conflicting-order');
          }
          remember(selection, found.orderId.toString(), found.remark);
          return await statusWithFees(client, selection, found);
        });
      } catch (error) {
        throw mappedError(error);
      }
    },

    async snapshot(account: TradingAccount): Promise<{ cash: number; positions: readonly HoldingView[]; equity?: number }> {
      try {
        return await withClient(account, async (client, credentials) => {
          const selection = await selectionOf(client, account, credentials);
          const header: FutuTrdHeader = { trdEnv: selection.trdEnv, accId: selection.accId, trdMarket: selection.trdMarket };
          const currency = selection.trdMarket === TRD_MARKET.HKCC ? 3 : selection.trdMarket;
          const fundsResponse = await readTrade(client, selection, CMD_GET_FUNDS, new Writer().bytes(1, encodeTrdHeader(header)).int(3, currency).finish());
          const positionsResponse = await readTrade(client, selection, CMD_GET_POSITION_LIST, encodeHeaderRequest(header));
          const funds = decodeFundsResponse(fundsResponse);
          const positions = decodePositionListResponse(positionsResponse);
          if (funds.currency && funds.currency !== currency) throw new FutuProtocolError('Funds 币种与交易市场不一致');
          const primaryCash = funds.cashInfos.find((one) => one.currency === currency);
          const cash = primaryCash?.cash ?? funds.cash;
          const availableCash = funds.availableFunds ?? primaryCash?.availableBalance;
          return {
            cash,
            equity: funds.totalAssets,
            ...(funds.margin === undefined ? {} : { margin: funds.margin }),
            ...(funds.maintenanceMargin === undefined ? {} : { maintenanceMargin: funds.maintenanceMargin }),
            ...(availableCash === undefined ? {} : { availableCash }),
            ...(funds.power === undefined ? {} : { buyingPower: funds.power }),
            ...(funds.frozenCash === undefined ? {} : { frozenCash: funds.frozenCash }),
            ...(funds.unrealizedPL === undefined ? {} : { unrealizedPnl: funds.unrealizedPL }),
            ...(funds.realizedPL === undefined ? {} : { realizedPnl: funds.realizedPL }),
            positions: mapHoldings(positions, selection.trdMarket),
          };
        });
      } catch (error) {
        throw mappedError(error);
      }
    },

    async openOrders(account: TradingAccount): Promise<readonly unknown[]> {
      try {
        return await withClient(account, async (client, credentials) => {
          const selection = await selectionOf(client, account, credentials);
          const orders = await todayOrders(client, selection);
          const rows: Record<string, unknown>[] = [];
          for (const order of orders) {
            remember(selection, order.orderId.toString(), order.remark);
            const row = openOrderRowOf(order, selection.trdMarket);
            if (row !== undefined) rows.push(row);
          }
          return rows;
        });
      } catch (error) {
        throw mappedError(error);
      }
    },

    async cancel(account: TradingAccount, clientOrderId: string, venueOrderId?: string): Promise<boolean> {
      try {
        return await withClient(account, async (client, credentials) => {
          const selection = await selectionOf(client, account, credentials);
          const header: FutuTrdHeader = { trdEnv: selection.trdEnv, accId: selection.accId, trdMarket: selection.trdMarket };
          const orders = await todayOrders(client, selection);
          const target = findOrder(orders, venueOrderId, clientOrderId);
          if (!target || isTerminalStatus(orderStatusOf(target.orderStatus))) return false;
          if (target.orderStatus === 12 || target.orderStatus === 13) return true;
          if (orderStatusOf(target.orderStatus) === 'unknown') throw executionError('unknown', 'futu-order-state-unknown');
          const orderId = target.orderId;
          const packet = client.nextPacketId();
          try {
            await writeRequest(client, CMD_MODIFY_ORDER, encodeModifyOrderC2S({
              packet, header, orderId, modifyOrderOp: FUTU_MODIFY_OP.Cancel,
            }), selection);
            // true 仅代表受理，核心随后调用 orderStatus 核对累计成交与终态。
            return true;
          } catch (error) {
            // 上游拒撤（已成交/已撤/已过期等）：重查一次，确认终态就按「没撤成」返回 false。
            if (error instanceof FutuError) {
              let terminal = false;
              try {
                const again = await todayOrders(client, selection);
                const found = findOrder(again, orderId.toString(), clientOrderId);
                terminal = found !== undefined && isTerminalStatus(orderStatusOf(found.orderStatus));
              } catch { /* 重查失败保留原始错误 */ }
              if (terminal || /已成交|已撤销|已撤单|已失效|已删除|不存在|不能撤|不可撤|already|cancel.*fail/i.test(error.message)) return false;
            }
            throw error;
          }
        });
      } catch (error) {
        throw mappedError(error);
      }
    },

    async modify(
      account: TradingAccount,
      order: RestingOrder,
      change: OrderModification,
    ): Promise<OrderStatusView> {
      if (change.qty === undefined && change.price === undefined && change.triggerPrice === undefined && change.postOnly === undefined && change.timeInForce === undefined) throw executionError('rejected', 'futu-modify-empty');
      if (change.postOnly === true) throw executionError('not-covered', 'futu-modify-post-only-unsupported');
      if (change.timeInForce !== undefined) {
        throw executionError('not-covered', 'futu-modify-time-in-force-unsupported');
      }
      if (order.accountId !== account.id || order.instrument.venue !== venue) throw executionError('unauthorized', 'futu-order-account-mismatch');
      try {
        return await withClient(account, async (client, credentials) => {
          const selection = await selectionOf(client, account, credentials);
          const header: FutuTrdHeader = { trdEnv: selection.trdEnv, accId: selection.accId, trdMarket: selection.trdMarket };
          let target = findOrder(await todayOrders(client, selection), order.venueOrderId, order.clientOrderId);
          if (target === undefined) {
            target = findOrder(await historyOrders(client, selection), order.venueOrderId, order.clientOrderId);
          }
          if (target === undefined) throw executionError('rejected', 'futu-modify-order-not-found');
          if (isTerminalStatus(orderStatusOf(target.orderStatus))) {
            throw executionError('rejected', 'futu-modify-order-not-open');
          }
          const nextQty = change.qty ?? target.qty;
          if (!Number.isFinite(nextQty) || nextQty <= 0) throw executionError('rejected', 'futu-modify-qty-invalid');
          if (nextQty <= target.fillQty) throw executionError('rejected', 'futu-modify-qty-below-filled');
          const nextPrice = change.price ?? target.price ?? 0;
          if (!Number.isFinite(nextPrice) || nextPrice <= 0) throw executionError('rejected', 'futu-modify-price-invalid');
          if (change.triggerPrice !== undefined
            && (!Number.isFinite(change.triggerPrice) || change.triggerPrice <= 0)) {
            throw executionError('rejected', 'futu-modify-trigger-invalid');
          }
          if (selection.trdMarket === TRD_MARKET.HKCC) throw executionError('not-covered', 'futu-hkcc-cancel-only');
          const symbol = futuSymbolOf(order.instrument.ticker);
          if (!symbol || tradeCodeOf(symbol) !== target.code || tradingMarket(mode, symbol) !== selection.trdMarket
            || sideOfTrdSide(target.trdSide) !== order.side || ![5, 10].includes(target.orderStatus)) {
            throw executionError('rejected', 'futu-modify-invalid-target');
          }
          if (change.triggerPrice !== undefined && ![11, 13].includes(target.orderType)) {
            throw executionError('not-covered', 'futu-modify-trigger-unsupported');
          }
          const trigger = change.triggerPrice ?? target.auxPrice;
          await checkTrade(client, {
            header: encodeTrdHeader(header), code: target.code, quoteMarket: symbol.marketCode, secMarket: secMarketOfSymbol(symbol),
            orderId: target.orderId, orderType: target.orderType, side: order.side, qty: nextQty, price: nextPrice,
            marketOrder: false, ...(trigger === undefined ? {} : { trigger }),
          }, now);
          const packet = client.nextPacketId();
          const response = await writeRequest(client, CMD_MODIFY_ORDER, encodeModifyOrderC2S({
            packet,
            header,
            orderId: target.orderId,
            modifyOrderOp: FUTU_MODIFY_OP.Normal,
            qty: nextQty,
            price: nextPrice,
            ...(change.triggerPrice === undefined ? {} : { auxPrice: change.triggerPrice }),
          }), selection);
          const s2c = bytesField(response, 4);
          if (s2c === undefined) throw executionError('unknown', 'futu-modify-missing-s2c');
          const responseOrderId = uint64Field(fieldsOf(s2c), 2);
          const venueOrderId = (responseOrderId ?? target.orderId).toString();
          const orders = await todayOrders(client, selection).catch(() => {
            throw executionError('unknown', 'futu-modification-unconfirmed');
          });
          const after = findOrder(orders, venueOrderId, order.clientOrderId);
          if (after !== undefined && (isTerminalStatus(orderStatusOf(after.orderStatus))
            || (after.qty === nextQty && after.price === nextPrice
              && (change.triggerPrice === undefined || change.triggerPrice === after.auxPrice)))) {
            remember(selection, after.orderId.toString(), after.remark);
            return await statusWithFees(client, selection, after);
          }
          throw executionError('unknown', 'futu-modification-unconfirmed');
        });
      } catch (error) {
        throw mappedError(error, true);
      }
    },

    watch(account: TradingAccount, onEvent: (event: { kind: 'order' | 'account'; at: number; clientOrderId?: string }) => void): () => void {
      let disposed = false;
      let seq = 0;
      let retry: ReturnType<typeof setTimeout> | undefined;
      let active: FutuClient | undefined;
      let pushOff: (() => void) | undefined;
      let disconnectOff: (() => void) | undefined;
      let backoffMs = watchBaseMs;
      const seen = new Set<string>();

      const cleanupAttempt = (): void => {
        if (pushOff !== undefined) { pushOff(); pushOff = undefined; }
        if (disconnectOff !== undefined) { disconnectOff(); disconnectOff = undefined; }
        if (active !== undefined) {
          const client = active;
          active = undefined;
          try { client.close(); } catch { /* 已关闭 */ }
        }
      };

      const scheduleRetry = (): void => {
        if (disposed || retry !== undefined) return;
        const wait = backoffMs;
        backoffMs = Math.min(backoffMs * 2, watchMaxMs);
        retry = setTimeout(() => {
          retry = undefined;
          void connectOnce();
        }, wait);
        (retry as unknown as { unref?: () => void }).unref?.();
      };

      const connectOnce = async (): Promise<void> => {
        if (disposed) return;
        const token = ++seq;
        let client: FutuClient | undefined;
        try {
          const credentials = await readCredentials(account);
          if (disposed || token !== seq) return;
          client = makeClient(credentials);
          active = client;
          const selection = await selectionOf(client, account, credentials);
          if (disposed || token !== seq) { client.close(); return; }
          pushOff = client.onPush((frame) => pushEventsOf(selection, seen, frame, onEvent));
          disconnectOff = client.onDisconnect(() => {
            if (disposed || token !== seq) return;
            cleanupAttempt();
            scheduleRetry();
          });
          await client.request(CMD_SUB_ACC_PUSH, encodeSubAccPushC2S([selection.accId]));
          if (disposed || token !== seq) return;
          backoffMs = watchBaseMs;
          if (token > 1) onEvent({ kind: 'account', at: now() });
        } catch {
          if (disposed || token !== seq) return;
          cleanupAttempt();
          scheduleRetry();
        }
      };

      void connectOnce();

      return () => {
        if (disposed) return;
        disposed = true;
        seq += 1;
        if (retry !== undefined) {
          clearTimeout(retry);
          retry = undefined;
        }
        cleanupAttempt();
      };
    },
  };
}
