// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 最小 RSS 解析(零依赖)。
 *
 * The Block 的 `rss.xml` 是 WordPress 风格的 RSS 2.0:标题/描述在 CDATA 里,
 * 有时带 HTML 与实体;频道里还有 `atom:link rel="next"` 指向下一页。本包只需要
 * `<item>` 的五个字段,不需要通用 XML 解析器 —— 引入一个依赖只为了读五段文本
 * 不划算,也会把 XML 的实体/命名空间问题带进构建。
 *
 * 边界:
 *  · **只认 RSS 2.0 的 `<item>`**;Atom 的 `<entry>` 不认,返回 undefined 让
 *    provider 折成 upstream-error(而不是假装「今天没有新闻」)。
 *  · CDATA 先拆壳再解码实体。CDATA 里的 `&amp;` 严格按 XML 应当是字面量,但
 *    真实 feed 经常把它写进去,这里按 HTML 文本的意图解码一次。
 *  · 未知实体保留原文,不吞掉内容。
 *
 * @module dsh-invest-provider-theblock/host/rss
 */

/** 一条 RSS item 的五个字段(都已去标签、解码、折叠空白)。 */
export interface RssItem {
  readonly title: string;
  readonly link?: string;
  readonly pubDate?: string;
  readonly description?: string;
  readonly guid?: string;
}

/** 常见命名/数字实体。保持单次解码:`&amp;lt;` 只变成 `&lt;`。 */
const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  sbquo: '‚',
  bdquo: '„',
  laquo: '«',
  raquo: '»',
  copy: '©',
  reg: '®',
  trade: '™',
  deg: '°',
  plusmn: '±',
  times: '×',
  divide: '÷',
  frac12: '½',
  frac14: '¼',
  frac34: '¾',
  sup2: '²',
  sup3: '³',
  micro: 'µ',
  para: '¶',
  sect: '§',
  middot: '·',
  bull: '•',
  dagger: '†',
  Dagger: '‡',
  permil: '‰',
  euro: '€',
  pound: '£',
  yen: '¥',
  cent: '¢',
  larr: '←',
  rarr: '→',
  uarr: '↑',
  darr: '↓',
  harr: '↔',
  le: '≤',
  ge: '≥',
  ne: '≠',
  asymp: '≈',
  infin: '∞',
  prime: '′',
  Prime: '″',
  oline: '‾',
  frasl: '⁄',
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  delta: 'δ',
  epsilon: 'ε',
  lambda: 'λ',
  mu: 'μ',
  pi: 'π',
  sigma: 'σ',
  omega: 'ω',
};

/**
 * 解码 XML/HTML 实体(单次)。
 * @param text - 原文。
 * @returns 解码后的文本;未知实体原样保留。
 */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z][a-z0-9]+);/gi, (whole, body: string) => {
    if (body.startsWith('#')) {
      const hex = body[1] === 'x' || body[1] === 'X';
      const code = Number.parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return whole;
      try {
        return String.fromCodePoint(code);
      } catch {
        return whole;
      }
    }
    return ENTITIES[body] ?? whole;
  });
}

/** 拆掉所有 CDATA 壳,保留内容。 */
function unwrapCdata(text: string): string {
  return text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
}

/**
 * 把一段 RSS 文本折成纯文本:拆 CDATA → 去 script/style → 去标签 → 解码实体
 * → 折叠空白。
 * @param raw - 标签内的原文。
 * @returns 适合直接显示的一行文本(可能为空串)。
 */
export function plainText(raw: string): string {
  const withoutScripts = unwrapCdata(raw)
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, ' ');
  // 标签换成空格而不是空串:"Bitcoin<b>hits</b>" 不能拼成 "Bitcoinhits"。
  const withoutTags = withoutScripts.replace(/<[^>]*>/g, ' ');
  return decodeEntities(withoutTags).replace(/\s+/g, ' ').trim();
}

/** 取一个标签里的原始文本(不剥 CDATA,交给 {@link plainText})。 */
function tagText(block: string, tag: string): string | undefined {
  const match = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}\\s*>`, 'i').exec(block);
  return match?.[1];
}

/** 取 `<link href="..."/>` 这种自闭合写法(Atom 风格)的地址。 */
function linkHref(block: string): string | undefined {
  const match = /<link\b[^>]*\bhref\s*=\s*"([^"]*)"[^>]*\/?>/i.exec(block)
    ?? /<link\b[^>]*\bhref\s*=\s*'([^']*)'[^>]*\/?>/i.exec(block);
  return match?.[1];
}

/** 可选的文本字段:空串按缺省处理。 */
function optional(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const text = plainText(value);
  return text === '' ? undefined : text;
}

/**
 * 解析一份 RSS 2.0 文档。
 *
 * @param xml - 原始响应文本。
 * @returns 全部 item;不是 RSS / 无法识别时 undefined。空频道返回 `[]`。
 */
export function parseRssItems(xml: string): RssItem[] | undefined {
  if (typeof xml !== 'string') return undefined;
  const text = xml.trim();
  if (text === '') return undefined;

  const isRss = /<rss\b/i.test(text) || /<channel\b/i.test(text);
  const blocks: string[] = [];
  const itemPattern = /<item(?:\s[^>]*)?>([\s\S]*?)<\/item\s*>/gi;
  for (let match = itemPattern.exec(text); match !== null; match = itemPattern.exec(text)) {
    if (match[1] !== undefined) blocks.push(match[1]);
  }

  if (!isRss && blocks.length === 0) return undefined;
  return blocks.map((block): RssItem => {
    const title = optional(tagText(block, 'title')) ?? '';
    const link = optional(tagText(block, 'link')) ?? optional(linkHref(block));
    const pubDate = optional(tagText(block, 'pubDate')) ?? optional(tagText(block, 'dc:date'));
    const description = optional(tagText(block, 'description'));
    const guid = optional(tagText(block, 'guid')) ?? optional(tagText(block, 'id'));
    return {
      title,
      ...(link === undefined ? {} : { link }),
      ...(pubDate === undefined ? {} : { pubDate }),
      ...(description === undefined ? {} : { description }),
      ...(guid === undefined ? {} : { guid }),
    };
  });
}
