// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * CoinDesk RSS 的 XML 解析（零依赖）。
 *
 * 上游是 RSS 2.0；核心 `FetchJson` 对非 JSON 响应保留原始字符串，这里只做四件
 * 事：切 `<item>`、取字段、解 CDATA / 实体、把描述压成纯文本。
 *
 * 为什么不用 XML 解析器：一个 RSS 的字段集固定到 `<title>/<link>/<pubDate>/
 * <description>/<guid>`，引入一个 DOM 实现（以及它带来的实体/命名空间差异）比
 * 这段正则更不稳定。形状不认识时返回 undefined，由 provider 折成
 * `upstream-error`，而不是把半份 feed 画成新闻。
 *
 * @module dsh-invest-provider-coindesk/host/rss
 */

/** 解析后的一条 RSS 条目。 */
export interface RssItem {
  readonly title: string;
  /** 原始链接；http(s) 校验在 provider 里做。 */
  readonly link?: string;
  /** epoch 毫秒；缺失/坏日期用调用方的 `now`。 */
  readonly publishedAt: number;
  /** 已去 HTML、已解实体、不超过 200 字。 */
  readonly summary?: string;
  /** 上游的稳定 id。 */
  readonly guid?: string;
}

/** 一整个 feed。 */
export interface ParsedRss {
  readonly items: readonly RssItem[];
  /** 条目里最新的 `publishedAt`；没有条目时 undefined。 */
  readonly latest?: number;
}

/** 摘要上限（与 `SUMMARY_MAX` 一致；这里不 import descriptor，保持解析器纯函数）。 */
const SUMMARY_LIMIT = 200;

/** 常见命名实体。只收新闻正文里真的会出现的那些。 */
const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  middot: '·',
  bull: '•',
  copy: '©',
  reg: '®',
  trade: '™',
  deg: '°',
  plusmn: '±',
  euro: '€',
  pound: '£',
  yen: '¥',
};

/**
 * 解 XML/HTML 实体。
 *
 * 未知实体原样保留（`&foo;` 仍是 `&foo;`）—— 删掉它会把上游的一处笔误变成
 * 一段丢字的标题。数字实体只接受合法码点。
 * @param text - 含实体的文本。
 * @returns 解过实体的文本。
 */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]+);/g, (whole, body: string) => {
    if (body.startsWith('#')) {
      const hex = body.length > 1 && (body[1] === 'x' || body[1] === 'X');
      const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (!Number.isInteger(code) || code <= 0 || code > 0x10ffff) return whole;
      try {
        return String.fromCodePoint(code);
      } catch {
        return whole;
      }
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/** 取出元素里的内容；处理 CDATA 包裹与自闭合/属性写法。 */
function elementOf(block: string, tag: string): string | undefined {
  const paired = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(block);
  const inner = paired?.[1]?.trim();
  if (inner !== undefined && inner !== '') return inner;

  // `<link href="..."/>` / `<atom:link href="..."/>` 的兜底。
  const attribute = new RegExp(`<${tag}\\b[^>]*\\b(?:href|url)=["']([^"']+)["']`, 'i').exec(block);
  return attribute?.[1]?.trim();
}

/** 把一段可能含多个 CDATA 段的内容拼起来；没有 CDATA 时原样返回。 */
function unwrapCdata(raw: string): string {
  const parts: string[] = [];
  const pattern = /<!\[CDATA\[([\s\S]*?)\]\]>/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(raw)) !== null) {
    parts.push(match[1] ?? '');
  }
  return parts.length > 0 ? parts.join('') : raw;
}

/**
 * XML/HTML 片段 → 一行纯文本。
 *
 * 顺序是「去 CDATA → 去注释/脚本 → 去标签 → 解实体 → 压空白」。先解实体再去
 * 标签会把 `&lt;script&gt;` 变成真的标签，所以实体放在最后。
 * @param raw - 元素原文。
 * @returns 纯文本；空片段返回空串。
 */
export function plainText(raw: string): string {
  const withoutCdata = unwrapCdata(raw);
  const withoutComments = withoutCdata.replace(/<!--[\s\S]*?-->/g, ' ');
  const withoutBlocks = withoutComments.replace(
    /<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,
    ' ',
  );
  const withoutTags = withoutBlocks.replace(/<[^>]*>/g, ' ');
  return decodeEntities(withoutTags).replace(/\s+/g, ' ').trim();
}

/** 一条 RSS 的 `<item>` 块。 */
function itemsOf(xml: string): string[] {
  const blocks: string[] = [];
  const pattern = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml)) !== null) {
    blocks.push(match[1] ?? '');
  }
  return blocks;
}

/** 解析一条 item；没有标题的条目直接丢掉。 */
function itemOf(block: string, now: number): RssItem | undefined {
  const title = plainText(elementOf(block, 'title') ?? '');
  if (title === '') return undefined;

  const rawDate = elementOf(block, 'pubDate');
  const parsed = rawDate === undefined ? Number.NaN : Date.parse(plainText(rawDate));
  const publishedAt = Number.isFinite(parsed) ? parsed : now;

  const summary = plainText(elementOf(block, 'description') ?? '').slice(0, SUMMARY_LIMIT).trim();
  const link = plainText(elementOf(block, 'link') ?? '');
  const guid = plainText(elementOf(block, 'guid') ?? '');

  return {
    title,
    publishedAt,
    ...(link === '' ? {} : { link }),
    ...(summary === '' ? {} : { summary }),
    ...(guid === '' ? {} : { guid }),
  };
}

/**
 * 解析 CoinDesk RSS。
 *
 * @param xml - 上游原始响应体（字符串）。
 * @param now - 缺失/坏 `pubDate` 时的兜底时刻。
 * @returns 条目（可能为空）与最新时间；不是 RSS 时 undefined。
 */
export function parseRssFeed(xml: string, now: number): ParsedRss | undefined {
  const text = xml.trim();
  if (text === '') return undefined;
  // 不是 RSS/Atom/RDF 的响应（JSON、纯文本、HTML 错误页）不是「空 feed」。
  if (!/<(?:rss|feed|rdf:RDF)\b/i.test(text)) return undefined;

  const items: RssItem[] = [];
  for (const block of itemsOf(text)) {
    const item = itemOf(block, now);
    if (item !== undefined) items.push(item);
  }

  return {
    items,
    ...(items.length === 0
      ? {}
      : { latest: items.reduce((newest, item) => Math.max(newest, item.publishedAt), 0) }),
  };
}
