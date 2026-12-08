// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 手动输入的一行 → venue + ticker。
 *
 * 只认 `/sources` 声明的交易所：`venue:ticker` 里的 venue 段必须先由源的 id 或
 * aliases 认领（大小写不敏感），解析结果是**源的规范 id** 加原样大写的 ticker。
 *
 * 客户端没有「裸 A 股默认走 tencent」这类缺省映射：没有前缀时它无法知道用户想要的
 * 是哪个源，猜一个没注册的交易所会得到一行永远没有价格的标的，比拒绝更坏。
 * 源还没回来时返回 `sources-unavailable`，界面显示可重试的空态，而不是先收下再挂空。
 *
 * @module dsh-invest-watchlist/client/manual
 */

import { parseInstrument, splitTickerMarket } from 'dsh-invest/identity';
import { indexVenues, resolveVenue, type SourceVenue } from './source-prefix.ts';

/** ticker 的合法字符:与 TradingView 导入一致,排除空格。 */
const TICKER = /^[A-Za-z0-9][A-Za-z0-9._/:-]*$/;

/** 手动输入的解析结论。 */
export type ManualParse =
  | {
    readonly ok: true;
    /** 规范源 id(解析结果,不是用户输入的原样)。 */
    readonly venue: string;
    /** 源侧 ticker(大写)。 */
    readonly ticker: string;
    /** 源声明过的市场键;输入里带了才出现。 */
    readonly market?: string;
  }
  /** 拿不到 `/sources`，无法确认交易所。 */
  | { readonly ok: false; readonly reason: 'sources-unavailable' }
  /** 形状不对（空、缺冒号、ticker 非法……）。 */
  | { readonly ok: false; readonly reason: 'bad-format' }
  /** venue 段合法但没有任何源用 id/alias 认领它。 */
  | { readonly ok: false; readonly reason: 'unknown-venue'; readonly venue: string };

/**
 * 把输入折成结构化标的。
 *
 * 这是用户输入的边界:只有这里读 `venue:ticker` 的写法,写进文档的是两个字段。
 * @param raw - 用户输入的一行。
 * @param venues - 当前 `/sources` 的 id/aliases；唯一的前缀真源。
 * @returns 解析结论（永不抛错）。
 */
export function parseManualInstrument(raw: string, venues?: readonly SourceVenue[]): ManualParse {
  const text = raw.trim();
  if (text === '') return { ok: false, reason: 'bad-format' };
  if (venues === undefined) return { ok: false, reason: 'sources-unavailable' };

  const parsed = parseInstrument(text);
  if (parsed === undefined) return { ok: false, reason: 'bad-format' };
  const resolved = resolveVenue(indexVenues(venues), parsed.venue, parsed.symbol);
  if (resolved === undefined) return { ok: false, reason: 'unknown-venue', venue: parsed.venue };

  const declared = venues.find((one) => one.id === resolved)?.venue?.markets;
  const split = declared === undefined || declared.length === 0
    ? { ticker: parsed.symbol }
    : splitTickerMarket(parsed.symbol, declared);
  // 场所没有市场表时，第二个冒号就是身份分隔符，不能当 ticker 收下。
  if (split.ticker.includes(':') && (declared === undefined || declared.length === 0)) {
    return { ok: false, reason: 'bad-format' };
  }
  const ticker = split.ticker.trim().toUpperCase();
  if (!TICKER.test(ticker)) return { ok: false, reason: 'bad-format' };
  return { ok: true, venue: resolved, ticker, ...(split.market === undefined ? {} : { market: split.market }) };
}
