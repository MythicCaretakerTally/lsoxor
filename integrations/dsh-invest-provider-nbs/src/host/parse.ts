// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 「数据发布」列表页与 PMI 文章页的纯解析。
 *
 * 两页都是静态 HTML（响应头不带 charset，靠 meta 声明 UTF-8）；这里不碰网络：
 * 字节 → 文本 → 数值，`datasets.ts` 负责取数与错误分类。
 *
 * 正文的坑：一句话常被切成多个 `<span>`，把标签换成空格就会得到
 * 「（ PMI ）为 49.4%」——只压括号里的空格会一条都匹配不到，所以先整段删空白。
 *
 * @module dsh-invest-provider-nbs/host/parse
 */

import { PMI_TITLE_KEYWORD, type PmiPayload } from '../shared/pmi.ts';
import type { CpiPayload, PpiPayload } from '../shared/prices.ts';

/** 数据面错误码（核心按 `code` 折成客户端错误码）。 */
export class NbsError extends Error {
  readonly code: 'rate-limited' | 'upstream-error';

  constructor(code: 'rate-limited' | 'upstream-error', message: string) {
    super(message);
    this.name = 'NbsError';
    this.code = code;
  }
}

/** 先严格 UTF-8，失败再 GBK。Node 的 `TextDecoder` 只有在 full-icu 构建里认 `gbk`。 */
export function decodeText(bytes: Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('gbk').decode(bytes);
  }
  return text.replace(/^\uFEFF/, '');
}

/** 列表页的条目：标题里含「采购经理指数」的第一个链接（同一篇文章有 PC / 移动三个副本）。 */
const ANCHOR = /<a\b[^>]*href="([^"]+)"[^>]*>[\s\S]*?<\/a>/g;

/**
 * 找列表页里第一篇标题含 `keyword` 的文章链接。
 *
 * 同一篇文章在列表里会有 PC / 移动几个副本，取第一个就够（都指向同一地址）。
 * @param html - 列表页。
 * @param keyword - 标题关键词。
 * @returns `href` 原文（相对列表页）；没有时 undefined。
 */
export function findReleaseHref(html: string, keyword: string): string | undefined {
  for (const match of html.matchAll(ANCHOR)) {
    const href = match[1];
    if (href !== undefined && match[0].includes(keyword)) return href;
  }
  return undefined;
}

/**
 * 找最新一期 PMI 文章的相对链接。
 * @param html - 列表页。
 * @returns `href` 原文（相对列表页）；没有时 undefined。
 */
export function findPmiHref(html: string): string | undefined {
  return findReleaseHref(html, PMI_TITLE_KEYWORD);
}

/**
 * 去掉 script/style 与标签，再删掉**全部**空白与 `&nbsp;`。
 *
 * 删空白不是美化：正文的 `（PMI）为49.4%` 被切成多个 span，任何按标签切词的做法
 * 都会在括号与数字两侧留下空格。
 * @param html - 文章页。
 * @returns 连成一段的正文。
 */
export function textOf(html: string): string {
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, '');
}

/** 一个百分数。 */
const PCT = String.raw`(\d+(?:\.\d+)?)%`;

/** 三个主指标。标题句是必需的；附注里的同名字样不带 `为 x%`，不会误中。 */
const MANUFACTURING = new RegExp(String.raw`制造业采购经理指数（PMI）为${PCT}`);
const NON_MANUFACTURING = new RegExp(String.raw`非制造业商务活动指数为${PCT}`);
const COMPOSITE = new RegExp(String.raw`综合PMI产出指数为${PCT}`);

/** 分档版式 ①：三者一句。 */
const TIERS_ALL = new RegExp(String.raw`大、中、小型企业PMI分别为${PCT}、${PCT}和${PCT}`);
/** 分档版式 ②：大型单说，中、小型合说。 */
const TIER_LARGE = new RegExp(String.raw`大型企业PMI为${PCT}`);
const TIERS_MIDS_MALL = new RegExp(String.raw`中、小型企业PMI分别为${PCT}和${PCT}`);
/** 分档版式 ③：三者各自成句。 */
const TIER_MEDIUM = new RegExp(String.raw`中型企业PMI为${PCT}`);
const TIER_SMALL = new RegExp(String.raw`小型企业PMI为${PCT}`);

/** 取第 `group` 个捕获组；没命中或不是有限数时 undefined。 */
function numOf(match: RegExpExecArray | null, group = 1): number | undefined {
  const raw = match?.[group];
  if (raw === undefined) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

/** 分档缺失留 null，不编。 */
function nullable(value: number | undefined): number | null {
  return value ?? null;
}

/** 标题里的 `YYYY年M月` → `YYYY-MM`。 */
function periodOf(text: string): string {
  const match = /(\d{4})年(\d{1,2})月/.exec(text);
  const year = match?.[1];
  const month = match?.[2];
  if (year === undefined || month === undefined) {
    throw new NbsError('upstream-error', '统计局 PMI 文章里读不到「YYYY年M月」。');
  }
  return `${year}-${month.padStart(2, '0')}`;
}

/** 三种分档版式；都读不到就整组 null。 */
function tiersOf(text: string): Pick<PmiPayload, 'large' | 'medium' | 'small'> {
  const all = TIERS_ALL.exec(text);
  if (all !== null) {
    return { large: nullable(numOf(all, 1)), medium: nullable(numOf(all, 2)), small: nullable(numOf(all, 3)) };
  }
  const midSmall = TIERS_MIDS_MALL.exec(text);
  return {
    large: nullable(numOf(TIER_LARGE.exec(text))),
    medium: nullable(numOf(midSmall, 1) ?? numOf(TIER_MEDIUM.exec(text))),
    small: nullable(numOf(midSmall, 2) ?? numOf(TIER_SMALL.exec(text))),
  };
}

/**
 * 解析一篇文章。
 *
 * 三个主指标缺一个就抛 `upstream-error`：把它们折成 null 会让调用方以为「这个月
 * 没有 PMI」，而实际是版式变了。
 * @param html - 文章页。
 * @param sourceUrl - 文章地址（进载荷）。
 * @returns 最新一期。
 * @throws NbsError `upstream-error` 当正文为空、标题/主指标读不到。
 */
export function parsePmiArticle(html: string, sourceUrl: string): PmiPayload {
  const text = textOf(html);
  if (text === '') throw new NbsError('upstream-error', '统计局 PMI 文章正文为空。');

  const manufacturing = numOf(MANUFACTURING.exec(text));
  const nonManufacturing = numOf(NON_MANUFACTURING.exec(text));
  const composite = numOf(COMPOSITE.exec(text));
  if (manufacturing === undefined || nonManufacturing === undefined || composite === undefined) {
    throw new NbsError(
      'upstream-error',
      '统计局 PMI 文章里读不到制造业 / 非制造业 / 综合产出指数，版式可能变了。',
    );
  }

  return {
    period: periodOf(text),
    manufacturing,
    nonManufacturing,
    composite,
    ...tiersOf(text),
    sourceUrl,
  };
}

/** 「上涨 / 下降 / 持平」+ 可选数值；`持平` 时上游不写百分数。 */
const CHANGE = String.raw`(上涨|下降|持平)(?:${PCT})?`;

/**
 * 把「上涨 0.7% / 下降 2.9% / 持平」折成带符号的数。
 *
 * 返回 null 表示这句里没有这个口径（版式变了或这一期没披露），由调用方决定是否
 * 当作错误 —— CPI 的分项在缺少时是 null，不编 0。
 * @param part - 已经切好的句子片段。
 * @param pattern - 以 {@link CHANGE} 结尾的正则；捕获组 1 是方向、2 是数值。
 * @returns 带符号的百分数；没命中时 null。
 */
function changeOf(part: string, pattern: RegExp): number | null {
  const match = pattern.exec(part);
  if (match === null) return null;
  if (match[1] === '持平') return 0;
  const value = match[2] === undefined ? undefined : Number(match[2]);
  if (value === undefined || !Number.isFinite(value)) return null;
  return match[1] === '下降' ? -value : value;
}

/**
 * 取 `start` 到 `end` 之间的片段；`end` 在前方时截到结尾。
 * @param text - 整段正文（已删空白）。
 * @param start - 起始关键词。
 * @param end - 结束关键词。
 * @returns 片段；`start` 不存在时为空串。
 */
function sliceBetween(text: string, start: string, end: string): string {
  const at = text.indexOf(start);
  if (at < 0) return '';
  const stop = text.indexOf(end, at + start.length);
  return stop < 0 ? text.slice(at) : text.slice(at, stop);
}

/**
 * 「1—M月平均」那句里的某个口径。
 * @param text - 正文。
 * @param label - 例如 `全国居民消费价格` / `工业生产者出厂价格`。
 * @returns 带符号的百分数；没有这句时 null。
 */
function averageOf(text: string, label: string): number | null {
  const at = text.indexOf('月平均');
  if (at < 0) return null;
  const stop = text.indexOf('。', at);
  const part = stop < 0 ? text.slice(at) : text.slice(at, stop);
  return changeOf(part, new RegExp(`${label}比上年同期${CHANGE}`));
}

/**
 * 解析一篇 CPI 文章。
 *
 * 同比与环比**必须分开切**：同一个「食品价格」在两段里数值不同，混着找会拿到前一
 * 段的数。切法是用「全国居民消费价格同比 / 环比」两句各自的起点，到下一段标题为止。
 * 同比与环比缺一个就抛 —— 折成 null 会让调用方以为这一期没发布。
 * @param html - 文章页。
 * @param sourceUrl - 文章地址（进载荷）。
 * @returns 最新一期 CPI。
 * @throws NbsError `upstream-error` 当正文为空或两个主口径读不到。
 */
export function parseCpiArticle(html: string, sourceUrl: string): CpiPayload {
  const text = textOf(html);
  if (text === '') throw new NbsError('upstream-error', '统计局 CPI 文章正文为空。');

  const yoyPart = sliceBetween(text, '全国居民消费价格同比', '全国居民消费价格环比');
  const momPart = sliceBetween(text, '全国居民消费价格环比', '一、');

  const yoy = changeOf(yoyPart, new RegExp(`全国居民消费价格同比${CHANGE}`));
  const mom = changeOf(momPart, new RegExp(`全国居民消费价格环比${CHANGE}`));
  if (yoy === null || mom === null) {
    throw new NbsError(
      'upstream-error',
      '统计局 CPI 文章里读不到全国居民消费价格的同比 / 环比，版式可能变了。',
    );
  }

  // 分项只在同比段里取：环比段的同一个词是另一个数。
  return {
    period: periodOf(text),
    yoy,
    mom,
    urbanYoy: changeOf(yoyPart, new RegExp(`城市${CHANGE}`)),
    ruralYoy: changeOf(yoyPart, new RegExp(`农村${CHANGE}`)),
    foodYoy: changeOf(yoyPart, new RegExp(`(?<!非)食品价格${CHANGE}`)),
    nonFoodYoy: changeOf(yoyPart, new RegExp(`非食品价格${CHANGE}`)),
    consumerYoy: changeOf(yoyPart, new RegExp(`消费品价格${CHANGE}`)),
    serviceYoy: changeOf(yoyPart, new RegExp(`服务价格${CHANGE}`)),
    averageYoy: averageOf(text, '全国居民消费价格'),
    sourceUrl,
  };
}

/**
 * 解析一篇 PPI 文章。
 *
 * 出厂价与购进价是两行不同的数：`工业生产者购进价格(?:比上年同期)?` 不会误中
 * 「购进价格同比…」那句（中间隔着「同比」）。出厂价的同比 / 环比缺一个就抛。
 * @param html - 文章页。
 * @param sourceUrl - 文章地址（进载荷）。
 * @returns 最新一期 PPI。
 * @throws NbsError `upstream-error` 当正文为空或出厂价的同比 / 环比读不到。
 */
export function parsePpiArticle(html: string, sourceUrl: string): PpiPayload {
  const text = textOf(html);
  if (text === '') throw new NbsError('upstream-error', '统计局 PPI 文章正文为空。');

  const lead = sliceBetween(text, '全国工业生产者出厂价格同比', '一、');
  const exFactoryYoy = changeOf(lead, new RegExp(`全国工业生产者出厂价格同比${CHANGE}`));
  const exFactoryMom = changeOf(lead, new RegExp(`全国工业生产者出厂价格同比[^。]*?环比${CHANGE}`));
  if (exFactoryYoy === null || exFactoryMom === null) {
    throw new NbsError(
      'upstream-error',
      '统计局 PPI 文章里读不到出厂价格的同比 / 环比，版式可能变了。',
    );
  }

  return {
    period: periodOf(text),
    exFactoryYoy,
    exFactoryMom,
    purchaseYoy: changeOf(lead, new RegExp(`工业生产者购进价格同比${CHANGE}`)),
    purchaseMom: changeOf(lead, new RegExp(`工业生产者购进价格同比[^。]*?环比${CHANGE}`)),
    averageExFactoryYoy: averageOf(text, '工业生产者出厂价格'),
    averagePurchaseYoy: changeOf(
      (() => {
        const at = text.indexOf('月平均');
        if (at < 0) return '';
        const stop = text.indexOf('。', at);
        return stop < 0 ? text.slice(at) : text.slice(at, stop);
      })(),
      new RegExp(`工业生产者购进价格(?:比上年同期)?${CHANGE}`),
    ),
    sourceUrl,
  };
}
