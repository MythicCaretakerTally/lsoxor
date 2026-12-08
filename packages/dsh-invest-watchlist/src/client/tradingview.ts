// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * TradingView 自选列表(纯文本导出)的解析。
 *
 * ## 只认 `/sources` 的 id/aliases
 *
 * 解析读**调用方给的 `/sources` 投影**：源的 `id` 与 `aliases` 就是
 * TradingView 前缀（大小写不敏感）。插件新装的 provider（例如 `NASDAQ`、`FMP`）
 * 不必改代码，只要它在 `/sources` 里声明了对应的 id/alias。
 *
 * 客户端**没有**交易所缺省表：拿不到源时返回 `sourcesUnavailable`，一行都不解析。
 * 缺省表会把「宿主根本没有这个源」包装成一次看起来成功的导入，而结果只是几行
 * 永远空白的价格 —— 不猜比猜错好。
 *
 * 前缀不认识（如 `UNKNOWN:AAPL`）时整行拒绝，并把原因写进 {@link TradingViewRejection}：
 * 界面据此告诉用户「哪些前缀没被识别」，而不是只报一个跳过的行数。
 *
 * ## skipped 的语义
 *
 * 空行与 `#` 注释、表头不计数:它们不携带标的,把分节标题算进「跳过」会让一个
 * 五处分节的正常文件报告「跳过 5」。其余每种「这一行没变成新标的」都计一次 ——
 * 未知交易所、坏行、重复行。重复行也计:标的确实已经在结果里,但用户少看到的是
 * 一行文件内容,静默吞掉它就违反「导入不能悄悄少一行」。
 *
 * ## 纯字符串
 *
 * 不碰 `document`、不发请求:选文件与写文档属于界面层,解析可以单独钉住每一种
 * 坏输入。导出可能是逐行 ticker、CSV 或 TSV,所以只读每行的**第一个单元格**。
 *
 * @module dsh-invest-watchlist/client/tradingview
 */

import { indexVenues, resolveVenue, type SourceVenue } from './source-prefix.ts';

/**
 * `/sources` 里解析前缀需要的字段。
 *
 * 保留这个别名是为了让调用方不必依赖 `source-prefix` 模块；形状就是
 * {@link SourceVenue}。
 */
export type TradingViewVenue = SourceVenue;

/** 一行没有变成标的的原因。 */
export type TradingViewRejectReason =
  /** 没有交易所前缀（或前缀为空）。 */
  | 'missing-venue'
  /** 前缀不在 `/sources` 的 id/aliases 里。 */
  | 'unknown-venue'
  /** ticker 形状不合法（空、含空格、第二个冒号……）。 */
  | 'bad-ticker'
  /** 引号没闭合，整行读不出单元格。 */
  | 'unreadable'
  /** 同一个标的已经在结果里。 */
  | 'duplicate';

/** 一条被拒绝的内容行。 */
export interface TradingViewRejection {
  /** 文件里的行号（1 起）。 */
  readonly line: number;
  /** 读出的单元格（trim 后）；读不出时是原始行。 */
  readonly cell: string;
  readonly reason: TradingViewRejectReason;
  /** `unknown-venue` 时是没被认领的前缀（大写）。 */
  readonly prefix?: string;
}

/** 一次解析的结果。 */
export interface TradingViewItem {
  readonly venue: string;
  readonly ticker: string;
}

export interface TradingViewParse {
  /** 去重后的结构化条目,保持文件里的先后顺序。 */
  readonly items: TradingViewItem[];
  /** 没有变成新标的的行数(不含空行、注释与表头)。 */
  readonly skipped: number;
  /** 没拿到 `/sources` 时置位：没有解析任何行，`items` 恒为空。 */
  readonly sourcesUnavailable?: true;
  /** 每一条没变成标的的内容行及原因；没有拒绝时省略。 */
  readonly rejected?: readonly TradingViewRejection[];
}

/**
 * 表头行的首列(小写比较)。
 *
 * `#` 开头的分节标题已经由注释规则吃掉;这里挡的是导出成 CSV 时那行列名,
 * 它长得像标的但没有交易所前缀,不该被报成「跳过 1」。
 */
const HEADER_CELLS: ReadonlySet<string> = new Set([
  'symbol',
  'symbols',
  'ticker',
  'tickers',
  'instrument',
  'name',
  'watchlist',
]);

/**
 * ticker 的合法字符。
 *
 * 只排除明显不是 ticker 的东西(空格、第二个冒号、`$` 等):写太严会拒掉交易所
 * 的合法后缀(`.P`、`-USD`),而写太松会把 CSV 的第二列当成 ticker。首字符不能是
 * 分隔符,避免 `,BTCUSDT` 这种空交易所的行靠 trim 混过去。
 */
const TICKER = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

/** 一行里的单元格分隔符:导出可能是 CSV 或 TSV。 */
const CELL_SEPARATOR = /[,\t;]/;

/**
 * 取一行的第一个单元格。
 *
 * 整行被引号包住(`"BINANCE:BTCUSDT"`)与带名字的 CSV 行(`"BINANCE:BTCUSDT",BTC`)
 * 都从这里过。引号没闭合时返回 undefined(坏行),而不是把剩下的引号当 ticker。
 * @param line - 已 trim 的非空行。
 * @returns 单元格文本;引号坏掉时 undefined。
 */
function firstCell(line: string): string | undefined {
  const quote = line[0];
  if (quote === '"' || quote === "'") {
    const end = line.indexOf(quote, 1);
    if (end < 0) return undefined;
    return line.slice(1, end);
  }
  const end = line.search(CELL_SEPARATOR);
  return end < 0 ? line : line.slice(0, end);
}

/**
 * 解析一份 TradingView 自选导出。
 *
 * 解析永不抛错:一份全是坏行的文件返回空数组加一个等于行数的 `skipped`,界面
 * 据此提示,而不是让导入按钮炸掉。`venues` 缺席时返回 `sourcesUnavailable`，
 * 不把任何前缀当成已知交易所。
 * @param text - 导出文件的全文(可带 BOM、CRLF、引号与注释)。
 * @param venues - 当前 `/sources` 的 id/aliases；这是唯一的前缀真源。
 * @returns 去重后的结构化条目、跳过的行数与拒绝原因。
 */
export function parseTradingViewList(text: string, venues?: readonly TradingViewVenue[]): TradingViewParse {
  const items: TradingViewItem[] = [];
  const rejected: TradingViewRejection[] = [];
  const seen = new Set<string>();
  const sourcesUnavailable = venues === undefined;
  const venueIndex = indexVenues(venues ?? []);
  let skipped = 0;

  const reject = (line: number, cell: string, reason: TradingViewRejectReason, prefix?: string): void => {
    skipped += 1;
    rejected.push({
      line,
      cell,
      reason,
      ...(prefix === undefined ? {} : { prefix }),
    });
  };

  const lines = text.split(/\r\n|\r|\n/);
  for (let index = 0; index < lines.length; index += 1) {
    // BOM 只该出现在文件头,但按行剥掉是无害的:它不可能出现在合法 ticker 里。
    const line = lines[index]!.replace(/^\uFEFF/, '').trim();
    if (line === '') continue;
    if (line.startsWith('#') || line.startsWith('//')) continue;

    const cell = firstCell(line);
    if (cell === undefined) {
      reject(index + 1, line, 'unreadable');
      continue;
    }
    const symbol = cell.trim();
    if (HEADER_CELLS.has(symbol.toLowerCase())) continue;

    // 源还没到:这一行不参与解析，界面按 sourcesUnavailable 显示专用空态。
    if (sourcesUnavailable) {
      skipped += 1;
      continue;
    }

    const colon = symbol.indexOf(':');
    const prefix = colon < 0 ? '' : symbol.slice(0, colon).trim().toUpperCase();
    if (prefix === '') {
      reject(index + 1, symbol, 'missing-venue');
      continue;
    }
    const venue = resolveVenue(venueIndex, prefix, symbol.slice(colon + 1));
    if (venue === undefined) {
      reject(index + 1, symbol, 'unknown-venue', prefix);
      continue;
    }
    const ticker = symbol.slice(colon + 1).trim().toUpperCase();
    if (!TICKER.test(ticker)) {
      reject(index + 1, symbol, 'bad-ticker');
      continue;
    }

    const key = `${venue}\u0000${ticker}`;
    if (seen.has(key)) {
      reject(index + 1, symbol, 'duplicate');
      continue;
    }
    seen.add(key);
    items.push({ venue, ticker });
  }

  return {
    items,
    skipped,
    ...(sourcesUnavailable ? { sourcesUnavailable: true as const } : {}),
    ...(rejected.length === 0 ? {} : { rejected }),
  };
}
