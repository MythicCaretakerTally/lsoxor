// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 市场身份模型（M0）。
 *
 * 身份 = `venue + family + contract + symbol`。这里做三件事:
 *
 * 1. **只在一处拼键** —— {@link marketKey} 是规范市场键的唯一生成处；
 *    其它地方出现第二套拼法（`future-usdt`、`perp` 之类）都是缺陷。
 * 2. **`venue` 只 trim、不改写大小写** —— `venueId(' sse ')` 合法、`venueId('SSE')`
 *    拒绝；静默小写化会让两个不同的 id 悄悄合并。唯一的例外是
 *    {@link parseInstrument}：它解析的是用户手写的旧字符串，venue 段按查找 id
 *    小写化（与历史行为一致），但声明式入口始终走 `venueId` 的严格规则。
 * 3. **`parseInstrument` 不猜 family** —— 旧的 `VENUE:TICKER` 字符串里没有市场轴，
 *    所以只拆出 `venue` 与 `symbol`；family 由 manifest / 调用方给出。
 *
 * 周期类型用契约层的 {@link Resolution}（`'1m'` / `'1h'` / `'1d'` / `'3M'`），
 * 它也是 `shared/invest/timeframe.ts` 的 `Timeframe` 别名所指向的类型。
 *
 * @module dsh-invest/shared/invest/identity
 */

import type { Resolution } from '../market/time.ts';
import type { LocalizedText } from '../locale.ts';

/**
 * venue id 的形状：小写字母开头，只含小写字母、数字、`_`、`-`、`.`，最多 32 字符。
 *
 * `.` 是**聚合器的命名空间分隔符**（`ccxt.coinbase`）：`VENUE:TICKER` 里的冒号
 * 已经被符号本身用掉（ccxt 的永续 ticker 是 `SP500/USD:PUSD`），所以 venue id 里
 * 不能再放冒号。
 */
const VENUE_ID = /^[a-z][a-z0-9_.-]{0,31}$/;

/** 需要合约条款的家族。 */
const CONTRACT_FAMILIES: ReadonlySet<string> = new Set(['perp', 'future', 'option']);

/**
 * 一个上游接入点。
 *
 * 刻意是裸字符串而不是 brand:providers 不能 value-import 核心，brand 只能靠
 * `as VenueId` 伪造；实际把关在 {@link venueId} 与注册期校验。
 */
export type VenueId = string;

/**
 * 标的串：`venue[:market]:ticker`（例如 `BINANCE:linear-usdt:BTC/USDT:USDT`）。
 *
 * 它**不是**「不可读的实体 id」——它就是一份结构化标的引用被写成了串。唯一合法的
 * 解析入口是 {@link parseInstrumentRef}（有了 venue 的市场表就用
 * {@link splitTickerMarket}）。任何 `indexOf(':')` / `split(':')` / 自写正则都是在
 * 重写这份语法，而每多一份写法，语义就多一种漂移方式。
 *
 * 真正不可读的实体身份在 `shared/market/ids.ts` 的 `InstrumentId`；两者不要混用。
 */
export type SymbolKey = string;

/**
 * 交易机制（family）。它只是身份的一轴；永续的线性/反向在 {@link ContractSpec} 里。
 *
 * `prediction` 是**事件合约**：一个市场有 N 个 outcome，每个 outcome 的价格是报价
 * 币种价格（固定 1 美元结算的合约里它恰好是 0–1 概率；42 这类资金池分成合约里
 * 不是）。它不是现货，也不带合约条款（没有到期行权价、没有保证金），所以放在
 * 非合约家族里；outcome 的身份写在 ticker 里由 provider 定义。把它写成 `spot` 会让
 * 身份撒谎：自选/筛选/图表市场身份都会把事件结果代币当币价处理。
 */
export const MARKET_FAMILIES = [
  'spot', 'margin', 'perp', 'future', 'option', 'stock', 'etf', 'fund', 'fx', 'prediction',
] as const;

/** 交易机制。 */
export type MarketFamily = (typeof MARKET_FAMILIES)[number];

/** 合约条款。`perp` 只说明「永续」；真正区分市场的是这五个轴。 */
export interface ContractSpec {
  /** 结算币，例如 `USDT` / `BTC` / `cash`。键里统一小写。 */
  readonly settle: string;
  readonly margin: 'linear' | 'inverse';
  /** 到期时刻（epoch 毫秒）。`perp` 缺省；`future` / `option` 必填。 */
  readonly expiry?: number;
  /** 行权价；`option` 必填。 */
  readonly strike?: number;
  /** 看涨/看跌；`option` 必填。 */
  readonly right?: 'call' | 'put';
}

/** 复权方式。股票才有；crypto 恒为 `none`。 */
export type Adjust = 'none' | 'qfq' | 'hfq';

/** 一个可交易的标的。 */
export interface InstrumentRef {
  readonly venue: VenueId;
  readonly family: MarketFamily;
  /** perp / future / option 必填；其余家族不允许出现。 */
  readonly contract?: ContractSpec;
  /** 交易所自己的代码；crypto 用 ccxt 统一符号。 */
  readonly symbol: string;
}

/** 数据族。v1 只有 `trade`；funding / OI 等随各自计划加入。 */
export type SeriesKind = 'trade';

/** 一条可读取的序列：市场身份 + 周期 + 复权（+ 数据族）。 */
export interface SeriesKey extends InstrumentRef {
  /** 契约层周期：`'1m'` / `'1h'` / `'1d'` / `'1w'` / `'1M'`。 */
  readonly timeframe: Resolution;
  readonly adjust?: Adjust;
  readonly kind?: SeriesKind;
}

/** 规范市场键，例如 `spot` / `linear-usdt` / `future-linear-usdt-20250328`。 */
export type MarketKey = string;

/**
 * 市场键的结构身份：family + 可选合约条款。
 *
 * 声明方（manifest）本来就知道这两者，wire 上直接带它们，消费方不必用
 * {@link marketOfKey} 把键解回来。
 */
export interface MarketIdentity {
  readonly family: MarketFamily;
  readonly contract?: ContractSpec;
  /** 市场展示名（manifest 里本来就有的「日股 / 港股」这类词）。 */
  readonly display?: LocalizedText;
}

/**
 * 校验并返回一个 venue id。
 * @param raw - 原始 id。
 * @returns trim 后的 id。
 * @throws 形状不符时抛错；**绝不**改写大小写。
 */
export function venueId(raw: string): VenueId {
  const value = raw.trim();
  if (!VENUE_ID.test(value)) {
    throw new TypeError(`venue id 必须匹配 ${String(VENUE_ID)}:${JSON.stringify(raw)}`);
  }
  return value;
}

/** 到期日 → `YYYYMMDD`（UTC）。键里不写毫秒，避免时区/精度产生两个键。 */
function expiryDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10).replaceAll('-', '');
}

/**
 * 规范市场键：唯一拼接处。
 *
 * - 非合约家族只返回 family；
 * - `perp`：`<margin>-<settle>`（settle 小写）；
 * - `future`：`future-<margin>-<settle>-<YYYYMMDD>`；
 * - `option`：`option-<margin>-<settle>-<YYYYMMDD>-<strike>-<C|P>`。
 *
 * 非合约家族给了 contract 也抛错:静默忽略会让「多了一个轴」的调用方以为它生效了。
 * @param family - 交易机制。
 * @param contract - 合约条款；只有 perp / future / option 接受。
 * @returns 规范市场键。
 */
export function marketKey(family: MarketFamily, contract?: ContractSpec): MarketKey {
  const takesContract = CONTRACT_FAMILIES.has(family);
  if (contract === undefined) {
    if (takesContract) throw new TypeError(`marketKey: ${family} 需要 contract`);
    return family;
  }
  if (!takesContract) throw new TypeError(`marketKey: ${family} 不接受 contract`);
  if (contract.settle.trim() === '') throw new TypeError('marketKey: contract.settle 不能为空');
  /*
   * `-` 是键的分隔符。settle 里带它会拼出 `linear-us-dt` 这类键：`marketOfKey`
   * 按 `-` 切不出原来的 settle，往返身份就断了。宁可拒绝，也不产生一个读不回来
   * 的键。
   */
  if (contract.settle.includes('-')) {
    throw new TypeError(`marketKey: contract.settle 不能含 '-'（${JSON.stringify(contract.settle)}）`);
  }

  const settle = contract.settle.trim().toLowerCase();
  if (family === 'perp') return `${contract.margin}-${settle}`;
  if (contract.expiry === undefined) throw new TypeError(`marketKey: ${family} 需要 contract.expiry`);

  const day = expiryDay(contract.expiry);
  if (family === 'future') return `future-${contract.margin}-${settle}-${day}`;

  if (contract.strike === undefined || contract.right === undefined) {
    throw new TypeError('marketKey: option 需要 contract.strike 与 contract.right');
  }
  // 0/负/NaN 的行权价没有意义；写进键还会让 `marketOfKey` 读回一个不同身份
  // （它拒绝 `strike <= 0`），往返就此不对称。
  if (!Number.isFinite(contract.strike) || contract.strike <= 0) {
    throw new TypeError(`marketKey: option 的 contract.strike 必须是正数（${String(contract.strike)}）`);
  }
  const right = contract.right === 'call' ? 'C' : 'P';
  return `option-${contract.margin}-${settle}-${day}-${contract.strike}-${right}`;
}

/**
 * 与 {@link marketKey} 相同，声明不完整时返回 undefined（不抛）。
 *
 * 声明来自 wire 时用它：一条坏声明只该丢掉自己，不该让整份投影解析失败。
 * @param family - 交易机制。
 * @param contract - 合约条款；只有 perp / future / option 接受。
 * @returns 规范市场键，或 undefined。
 */
export function marketKeyOf(family: MarketFamily, contract?: ContractSpec): MarketKey | undefined {
  try {
    return marketKey(family, contract);
  } catch {
    return undefined;
  }
}

/** 第一次出现的冒号；`VENUE:TICKER` 这一族语法只在这里定位冒号。 */
function colonSplit(text: string): { readonly head: string; readonly rest: string } | undefined {
  const value = text.trim();
  const colon = value.indexOf(':');
  if (colon <= 0) return undefined;
  return { head: value.slice(0, colon).trim(), rest: value.slice(colon + 1).trim() };
}

/**
 * 把旧的 `VENUE:TICKER` 拆成 `{ venue, symbol }`。
 *
 * 不返回 `InstrumentRef`：旧字符串里没有 family，猜一个（比如恒为 `spot`）会把
 * 「未知」写成「已知」。`venue` 段按 `venueId` 的规则校验，非法时返回 undefined
 * 而不是抛错 —— 解析用户输入不该让调用方写 try/catch。
 * @param text - 旧写法。
 * @returns 拆出的两段，或 undefined。
 */
export function parseInstrument(text: string): { venue: VenueId; symbol: string } | undefined {
  const split = colonSplit(text);
  if (split === undefined || split.rest === '') return undefined;
  try {
    return { venue: venueId(split.head.toLowerCase()), symbol: split.rest };
  } catch {
    return undefined;
  }
}

/**
 * 从 ticker 最前面剥掉**这个 venue 声明过的**市场键（`stock:000002` → `000002`）。
 *
 * Vela 的 ticker 是第三方字符串：文档标的 `VENUE:MARKET:TICKER` 被它按第一个冒号
 * 切成 provider + ticker，市场段就留在 ticker 里。调用方把「自己声明的市场表」给它，
 * 只有命中的前缀才剥 —— 别的 `a:b` 写法（ccxt 的 `BTC/USDT:USDT`）原样保留。
 * @param ticker - 行情面 ticker（可带市场段）。
 * @param declared - 该 venue 声明的市场键；缺席时不做任何剥离。
 * @returns 裸 ticker 与（识别出的）市场键。
 */
export function splitTickerMarket(
  ticker: string,
  declared: readonly string[] | undefined,
): { readonly ticker: string; readonly market?: MarketKey } {
  const split = colonSplit(ticker);
  if (split === undefined || split.head === '' || split.rest === '') return { ticker };
  const market = declared?.find((key) => key.toLowerCase() === split.head.toLowerCase());
  return market === undefined ? { ticker } : { ticker: split.rest, market };
}

/**
 * 结构化标的：venue + 可选规范市场键 + ticker。`VENUE[:MARKET]:TICKER` 的解析结果。
 */
export interface InstrumentParts {
  readonly venue: VenueId;
  readonly market?: MarketKey;
  readonly ticker: string;
}

/**
 * 把 `VENUE[:MARKET]:TICKER` 拆成结构化标的。
 *
 * 市场段只在它是市场键时才占一段：给了 `declared`（该 venue 声明的市场表）就只认
 * 表里的键；没给时按全局市场键词表判（磁盘/迁移脚本这种拿不到 manifest 的地方）。
 * ticker 自带的冒号（ccxt 的交易对）不会被误剥。
 * @param text - 文档/动作里的标的串。
 * @param declared - 该 venue 声明的市场键；省略时用全局词表。
 * @returns 结构化标的；venue 非法或为空时 undefined。
 */
export function parseInstrumentRef(text: string, declared?: readonly string[]): InstrumentParts | undefined {
  const parsed = parseInstrument(text);
  if (parsed === undefined) return undefined;
  const split = declared === undefined ? splitTickerMarketGlobal(parsed.symbol) : splitTickerMarket(parsed.symbol, declared);
  return {
    venue: parsed.venue,
    ...(split.market === undefined ? {} : { market: split.market }),
    ticker: split.ticker,
  };
}

/**
 * 没有 venue 声明表时的拆法：只认全局市场键词表。
 *
 * 客户端拿不到 manifest 时用它；有声明表时用 {@link splitTickerMarket}。
 * @param ticker - 可能带市场键前缀的 ticker。
 * @returns 裸 ticker 与识别出的市场键。
 */
export function splitTickerMarketGlobal(ticker: string): { readonly ticker: string; readonly market?: MarketKey } {
  const split = colonSplit(ticker);
  if (split === undefined || split.head === '' || split.rest === '') return { ticker };
  return marketOfKey(split.head) === undefined ? { ticker } : { ticker: split.rest, market: split.head };
}

/**
 * 串里的 provider 段，大小写原样保留。
 *
 * Vela 的 venue 大小写敏感；外部串归一成 `venue:ticker` 时不能把 provider 段
 * 小写化。语法本身只在这里读一次。
 * @param symbol - `VENUE[:MARKET]:TICKER` 或裸 ticker。
 * @returns provider 段；没有冒号时返回原串。
 */
export function velaProviderOfSymbol(symbol: string): string {
  return colonSplit(symbol)?.head ?? symbol.trim();
}

/**
 * 结构化标的 → 对齐键(报价回包、客户端 Map 都按它对齐)。
 *
 * 只拼不拆:`venue` / `market` 归一成小写,ticker 原样；三段用 NUL 分隔,
 * `linear-usdt` 这类带连字符的键不会与相邻段拼出第二个键。它不是身份本身 ——
 * 身份就是三个字段,这个键只在需要 Map 键的地方用。
 * @param ref - 结构化标的。
 * @returns 对齐键。
 */
export function instrumentRefKey(ref: {
  readonly venue: string;
  readonly market?: string;
  readonly ticker: string;
}): string {
  return `${ref.venue.trim().toLowerCase()}\u0000${(ref.market ?? '').trim().toLowerCase()}\u0000${ref.ticker.trim()}`;
}

/**
 * 结构化标的 → Vela 的原生 `PROVIDER:TICKER` 键。
 *
 * Vela 的 `parseSymbol` 只认一个冒号；市场轴因此**不能**进这个串。结构化身份由
 * 调用方另外带着（图表文档的 `instrument` / `workspaceInstruments`），provider 的
 * 市场轴走 `noteSymbolFacts`。这个键只负责让 Vela 找到 provider 与 ticker。
 * @param parts - venue 与上游 ticker。
 * @returns Vela 串。
 */
export function velaSymbolOf(parts: {
  readonly venue: string;
  readonly ticker: string;
}): SymbolKey {
  return `${parts.venue}:${parts.ticker}`;
}

/**
 * 结构化标的 → `VENUE[:MARKET]:TICKER` 串。
 *
 * 只给 UI key、data 属性、遥测这类只能是字符串的出口用；落盘与跨模块传参一律
 * 直接传三个结构字段；串只用于出口。
 * @param ref - venue、可选规范市场键与源侧 ticker。
 * @returns 标的串。
 */
export function instrumentSymbolOf(ref: {
  readonly venue: string;
  readonly market?: string;
  readonly ticker: string;
}): SymbolKey {
  const market = ref.market?.trim() ?? '';
  return market === '' ? `${ref.venue}:${ref.ticker}` : `${ref.venue}:${market}:${ref.ticker}`;
}

/**
 * 规范市场键 → `family + contract`。
 *
 * 反向解析只服务「已经从 manifest 拿到市场键」的调用方（流订阅、旧 venue 别名、
 * 浏览器侧的市场选择器），不从 ticker 猜。语法与 {@link marketKey} 严格对称：
 * `spot` / `linear-usdt` / `future-linear-usdt-20250328` /
 * `option-inverse-btc-20241227-100000-C`。解析不了返回 undefined。
 *
 * settle 统一**大写**返回（`marketKey` 里写进键的是小写）；它是合约条款，不是键
 * 的一部分，两个大小写不该产生两种身份。
 * @param key - `marketKey()` 产出的键。
 * @returns 身份轴，或 undefined。
 */
export function marketOfKey(key: string): { readonly family: MarketFamily; readonly contract?: ContractSpec } | undefined {
  const value = key.trim();
  if (value === '') return undefined;
  if (NON_CONTRACT_FAMILIES.has(value)) return { family: value as MarketFamily };
  const parts = value.split('-');

  // perp：`<margin>-<settle>`
  if (parts.length === 2) {
    const margin = marginOf(parts[0]);
    const settle = parts[1];
    if (margin === undefined || settle === undefined || settle === '') return undefined;
    return { family: 'perp', contract: { margin, settle: settle.toUpperCase() } };
  }

  // future：`future-<margin>-<settle>-<YYYYMMDD>`
  if (parts.length === 4 && parts[0] === 'future') {
    const margin = marginOf(parts[1]);
    const settle = parts[2];
    const expiry = expiryOf(parts[3]);
    if (margin === undefined || settle === undefined || settle === '' || expiry === undefined) return undefined;
    return { family: 'future', contract: { margin, settle: settle.toUpperCase(), expiry } };
  }

  // option：`option-<margin>-<settle>-<YYYYMMDD>-<strike>-<C|P>`
  if (parts.length === 6 && parts[0] === 'option') {
    const margin = marginOf(parts[1]);
    const settle = parts[2];
    const expiry = expiryOf(parts[3]);
    /*
     * 行权价只认十进制正整数写法：`Number('1e3')` / `Number('0100')` 都能过
     * `Number.isFinite`，但它们不是 `marketKey()` 会写出的键，读回来就成了两个
     * 不同的身份。正则先挡住，剩下的一定是规范写法。
     */
    const strikeText = parts[4];
    const strike = strikeText === undefined || !/^[1-9]\d*$/.test(strikeText)
      ? Number.NaN
      : Number(strikeText);
    const right = parts[5] === 'C' ? 'call' : parts[5] === 'P' ? 'put' : undefined;
    if (margin === undefined || settle === undefined || settle === '' || expiry === undefined
      || !Number.isFinite(strike) || strike <= 0 || right === undefined) {
      return undefined;
    }
    return { family: 'option', contract: { margin, settle: settle.toUpperCase(), expiry, strike, right } };
  }
  return undefined;
}

/** 没有合约条款的家族；其余家族必须能从键里读回合约。 */
const NON_CONTRACT_FAMILIES: ReadonlySet<string> = new Set([
  'spot', 'margin', 'stock', 'etf', 'fund', 'fx', 'prediction',
]);

/** 合约的 `margin` 轴只认这两个值。 */
function marginOf(value: string | undefined): 'linear' | 'inverse' | undefined {
  return value === 'linear' || value === 'inverse' ? value : undefined;
}

/**
 * `YYYYMMDD` → epoch ms（UTC）；不是**真实存在**的八位日期时 undefined。
 *
 * `Date.UTC(2025, 1, 30)` 不报错，它滚成 3 月 2 日 —— 只校验数字会把
 * `20250230` 读成一个合法但不同的到期日，键与合同就不再自洽。回写一遍日期
 * 分量，不许规范化。
 */
function expiryOf(day: string | undefined): number | undefined {
  if (day === undefined || !/^\d{8}$/.test(day)) return undefined;
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(4, 6)) - 1;
  const date = Number(day.slice(6, 8));
  const at = Date.UTC(year, month, date);
  if (!Number.isFinite(at)) return undefined;
  const back = new Date(at);
  if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month || back.getUTCDate() !== date) {
    return undefined;
  }
  return at;
}
