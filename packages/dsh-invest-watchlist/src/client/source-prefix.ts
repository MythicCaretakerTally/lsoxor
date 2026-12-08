// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 交易所前缀的唯一解析表：只认 `/sources` 投影的 `id` / `aliases`。
 *
 * 两个入口共用这一份映射：TradingView 文件的前缀（`BINANCE:BTCUSDT`）与手动输入的
 * `venue:ticker`。客户端不再内置任何交易所缺省表 —— 缺省表会让「宿主没有这个源」与
 * 「宿主有这个源」在界面上表现成同一件事，而前者只会在表里留下一行永远空白的价格。
 *
 * ## 为什么解析需要 ticker
 *
 * 上交所/深交所的 ETF 源与腾讯 A 股源会争同一个前缀：`sse` / `szse` 用 id 占了
 * `SSE` / `SZSE`，腾讯用 `aliases: ['SSE', 'SZSE', 'BSE']` 声明同一组前缀。只按
 * 「先 id 后 alias」解析，腾讯的别名永远轮不到，`SSE:600519` 会被送进只做 ETF 的
 * `sse` 源。这里按 ticker 选目标：`SSE` 的 `5xxxxx` 与 `SZSE` 的 `1[5-8]xxxx`
 * 是 ETF，归交易所自己的源；其余 A 股代码归 `tencent`；`BSE` 归 `tencent`。
 *
 * 拿不到 `/sources` 时调用方必须给出可断言的空态/错误，不能靠猜。本模块只回答
 * 「给定的前缀 + ticker 能不能解析」，把「源还没回来」交给调用方判断。
 *
 * @module dsh-invest-watchlist/client/source-prefix
 */

/** `/sources` 里解析前缀需要的字段。 */
export interface SourceVenue {
  /** 宿主 venue / 源 id。 */
  readonly id: string;
  /** 旧 provider 段或交易所前缀；与 `id` 一起参与前缀匹配。 */
  readonly aliases?: readonly string[];
  /** 宿主 venue 的 manifest 投影；手动输入靠 `markets` 剥市场段。 */
  readonly venue?: { readonly markets?: readonly string[] };
}

/** `/sources` 折成两张查找表；构造一次，逐行解析复用。 */
export interface SourceVenueIndex {
  /** 大写 `id` → 源 id。 */
  readonly ids: ReadonlyMap<string, string>;
  /** 大写 alias → 源 id。同前缀多个声明者时先到先得。 */
  readonly aliases: ReadonlyMap<string, string>;
}

/**
 * 前缀的 ticker 规则。
 *
 * 只有同时被「交易所自己的源」与「腾讯 A 股源」声明的前缀需要它；其余前缀仍走
 * 「id 优先、alias 兜底」。
 */
const ETF_TICKER: Readonly<Record<string, RegExp>> = {
  // 与 provider 的目录一致：上交所 51/52/53/55/56/58，深交所 158/159。
  SSE: /^(?:5[12356]|58)\d{4}$/,
  SZSE: /^1(?:58|59)\d{3}$/,
};

/** 这些前缀下，非 ETF 的代码属于腾讯 A 股源。 */
const A_SHARE_PREFIXES: ReadonlySet<string> = new Set(['SSE', 'SZSE', 'BSE']);

/**
 * 把 `/sources` 投影折成前缀查找表。
 *
 * id 与 alias 分开保存：`SSE` 既是 `sse` 的 id，也是 `tencent` 的 alias，
 * 合成一张 `Map` 会在登记阶段就把 alias 吃掉。
 * @param venues - 当前源的 id/aliases。
 * @returns 两张查找表。
 */
export function indexVenues(venues: readonly SourceVenue[]): SourceVenueIndex {
  const ids = new Map<string, string>();
  const aliases = new Map<string, string>();
  const add = (map: Map<string, string>, prefix: string, id: string): void => {
    const key = prefix.trim().toUpperCase();
    if (key !== '' && !map.has(key)) map.set(key, id);
  };
  for (const venue of venues) {
    const id = venue.id.trim();
    if (id === '') continue;
    add(ids, id, id);
    for (const alias of venue.aliases ?? []) add(aliases, alias, id);
  }
  return { ids, aliases };
}

/**
 * 解析一个交易所前缀（带 ticker 感知）。
 *
 * `SSE` / `SZSE` 下 ETF 代码归交易所自己的源（`sse` / `szse`），其余归声明了该
 * 别名的 A 股源（`tencent`）；`BSE` 归 `tencent`。没有对应源时返回 undefined，
 * 不把前缀硬塞给另一个源。
 * @param index - {@link indexVenues} 的结果。
 * @param prefix - 文件/输入里的前缀（大小写不敏感）。
 * @param ticker - 同一行的 ticker（已去空白；大小写不敏感）。
 * @returns 源 id；没有声明过这个前缀/没有匹配的源时 undefined。
 */
export function resolveVenue(index: SourceVenueIndex, prefix: string, ticker: string): string | undefined {
  const key = prefix.trim().toUpperCase();
  if (key === '') return undefined;
  const id = index.ids.get(key);
  const alias = index.aliases.get(key);
  if (id === undefined && alias === undefined) return undefined;

  const code = ticker.trim().toUpperCase();
  if (key === 'SSE' || key === 'SZSE') {
    return ETF_TICKER[key]!.test(code) ? (id ?? alias) : alias;
  }
  if (A_SHARE_PREFIXES.has(key)) return alias ?? id;
  return id ?? alias;
}
