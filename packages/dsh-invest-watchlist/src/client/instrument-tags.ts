/**
 * 自选第一列第二行末尾的分类标签:A 股板块与交收(T+0 / T+1)。
 *
 * 板块与交收都不是上游给的结构化字段(目录行只有 `assetClass` / `type`),只能按
 * 代码段判定 —— 判据与执行器的 A 股规则同源:沪 60x/68x、深 00x/30x、北 43/83/87/92,
 * 场内基金按代码段与名称判交收。港股是 5 位代码、加密/美股代码不是 6 位数字,
 * 因此不会被这些规则命中。
 *
 * 判不出时**不给标签**:宁可少一条,也不要给错。
 *
 * @module dsh-invest-watchlist/client/instrument-tags
 */

/** A 股板块。 */
export type AshareBoard = 'main' | 'chinext' | 'star' | 'bse';

/** 交收方式。 */
export type AshareSettle = 't0' | 't1';

/** 一只标的的标签(都缺席表示不是 A 股,或判不出)。 */
export interface AshareTags {
  readonly board?: AshareBoard;
  readonly settle?: AshareSettle;
}

/** 判定输入。 */
export interface InstrumentTagsInput {
  /** 源侧 ticker(`sh600519` / `510300` / `BTC/USDT`)。 */
  readonly ticker: string;
  /** 显示名;深市 159 段要靠它区分跨境/债券/黄金 ETF。 */
  readonly name?: string;
  /** 市场家族(stock / etf / spot …)。缺省时只看代码段。 */
  readonly family?: string;
}

/** 显式交易所前缀与后缀:`sh600519` / `600519.SH` / `600519.SS`。 */
const PREFIXED = /^(sh|sz|bj)(\d{6})$/;
const SUFFIXED = /^(\d{6})\.(sh|ss|sz|bj)$/;

/** 沪市代码段。 */
const SH_MAIN = /^(?:600|601|603|605)/;
const SH_STAR = /^(?:688|689)/;
/** 上交所场内基金:T+0 的跨境(513)、债券/货币(511)、黄金(518)。 */
const SH_FUND_T0 = /^(?:511|513|518)/;
/** 上交所指数(000/950 开头);A 股个股没有这两个段。 */
const SH_INDEX = /^(?:000|950)/;

/** 深市代码段。 */
const SZ_MAIN = /^(?:000|001|002|003)/;
const SZ_CHINEXT = /^(?:300|301)/;
/** 深证指数。 */
const SZ_INDEX = /^399/;

/** 北交所:92 新号段与 43/83/87 老号段(88 是股转挂牌,不是北交所上市)。 */
const BJ_STOCK = /^(?:43|83|87|92)/;

/** 场内基金代码段:沪 5 开头、深 1 开头。 */
const SH_FUND = /^5/;
const SZ_FUND = /^1/;

/** 可以带标签的市场家族。缺省时按代码段判,兼容没有 family 的旧条目。 */
const TRADABLE_FAMILIES: ReadonlySet<string> = new Set(['stock', 'etf', 'fund']);

/**
 * 跨境/债券/黄金/商品/货币类基金名称词。
 *
 * 与 `dsh-invest-executor-paper` 的 `ashareEtfIsT0` 同一条判据:深市 159 段把各类
 * ETF 混在一起,只能靠名称区分;名称缺席时按 T+1(宁可锁一天)。
 */
const FUND_T0_NAME = /(?:跨境|QDII|海外|全球|国际|亚太|东南亚|沙特|印度|越南|美国|日本|韩国|德国|法国|中概|港股|恒生|纳指|标普|日经|黄金|白银|豆粕|有色|能源|原油|商品|国债|地方债|信用债|短融|政金债|债|货币|日利|添益|保证金|现金)/;

/** 交易所。 */
type AshareExchange = 'sh' | 'sz' | 'bj';

/**
 * ticker → 交易所 + 6 位代码。
 *
 * 裸代码按首位数字判所(与腾讯的归一化规则一致):92 是北交所新号段,必须先判,
 * 否则 `920982` 会被当成沪市 B 股。
 * @param raw - 源侧 ticker。
 * @returns 交易所与代码;不是 A 股/场内基金写法时 undefined。
 */
function ashareCodeOf(raw: string): { readonly exchange: AshareExchange; readonly code: string } | undefined {
  const text = raw.trim().toLowerCase();
  const prefixed = PREFIXED.exec(text);
  if (prefixed !== null) {
    return { exchange: prefixed[1] as AshareExchange, code: prefixed[2] ?? '' };
  }
  const suffixed = SUFFIXED.exec(text);
  if (suffixed !== null) {
    // Yahoo 把上交所写成 `.SS`。
    const exchange = suffixed[2] === 'ss' ? 'sh' : suffixed[2];
    return { exchange: exchange as AshareExchange, code: suffixed[1] ?? '' };
  }
  if (!/^\d{6}$/.test(text)) return undefined;
  if (text.startsWith('92')) return { exchange: 'bj', code: text };
  const first = text[0];
  if (first === '6' || first === '9') return { exchange: 'sh', code: text };
  if (first === '0' || first === '3' || first === '2') return { exchange: 'sz', code: text };
  if (first === '4' || first === '8') return { exchange: 'bj', code: text };
  if (first === '5') return { exchange: 'sh', code: text };
  if (first === '1') return { exchange: 'sz', code: text };
  return undefined;
}

/**
 * 场内基金的交收。
 *
 * 沪市 511/513/518 本身就是 T+0 段;其余(含深市 159、LOF、REITs)看名称里的
 * 品种词,判不出按 T+1。
 * @param exchange - 交易所。
 * @param code - 6 位代码。
 * @param name - 显示名。
 * @returns T+0 或 T+1。
 */
function fundSettleOf(exchange: AshareExchange, code: string, name: string | undefined): AshareSettle {
  if (exchange === 'sh' && SH_FUND_T0.test(code)) return 't0';
  return FUND_T0_NAME.test((name ?? '').replace(/\s/g, '')) ? 't0' : 't1';
}

/**
 * 一只标的的 A 股标签。
 * @param input - ticker / 显示名 / 市场家族。
 * @returns 板块与交收;非 A 股或判不出时是空对象。
 */
export function ashareTagsOf(input: InstrumentTagsInput): AshareTags {
  const parsed = ashareCodeOf(input.ticker);
  if (parsed === undefined) return {};
  const { exchange, code } = parsed;
  const family = input.family?.trim().toLowerCase();
  if (family !== undefined && family !== '' && !TRADABLE_FAMILIES.has(family)) return {};

  // 指数不是可交易标的,板块与 T+0/T+1 都不适用。
  if (exchange === 'sh' && SH_INDEX.test(code)) return {};
  if (exchange === 'sz' && SZ_INDEX.test(code)) return {};

  const fund = (exchange === 'sh' && SH_FUND.test(code)) || (exchange === 'sz' && SZ_FUND.test(code));
  if (fund || family === 'etf' || family === 'fund') {
    // 声明成基金、代码却不是场内基金段(港美 ETF 等)时不给标签。
    if (!fund) return {};
    return { settle: fundSettleOf(exchange, code, input.name) };
  }

  if (exchange === 'bj') {
    return BJ_STOCK.test(code) ? { board: 'bse', settle: 't1' } : {};
  }
  if (exchange === 'sh') {
    if (SH_STAR.test(code)) return { board: 'star', settle: 't1' };
    if (SH_MAIN.test(code)) return { board: 'main', settle: 't1' };
    return {};
  }
  if (SZ_CHINEXT.test(code)) return { board: 'chinext', settle: 't1' };
  if (SZ_MAIN.test(code)) return { board: 'main', settle: 't1' };
  return {};
}
