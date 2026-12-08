/**
 * 人民银行社会融资规模增量：三级跳取数 + dataset 面。
 *
 * 链路（全部是官网页面与附件直链，没有 API）：
 *   1. 统计数据首页 → 「XXXX年统计数据」链接；
 *   2. 年份页 → 「社会融资规模」专题链接；
 *   3. 专题页 → 「社会融资规模增量统计表」那一段里的 `.xls` / `.xlsx` 直链；
 *   4. 下载附件，`binary: true` 拿字节，交给 {@link parseSocialFinancing}。
 *
 * @module dsh-invest-provider-pbc/host/datasets
 */

import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  CACHE_TTL_MS,
  FIRST_SUPPORTED_YEAR,
  MIN_INTERVAL_MS,
  MONEY_REPORT_TITLE,
  MONEY_SUPPLY_DATASET,
  PBC_BASE,
  PBC_NEWS_INDEX,
  PBC_STATS_INDEX,
  SOCIAL_FINANCING_DATASET,
  USER_AGENT,
  type MoneySupplyPayload,
  type SocialFinancingPayload,
} from '../shared/datasets.ts';
import { PbcError, parseMoneySupply, parseSocialFinancing } from './parse.ts';

/** 出站面只用到 fetchJson。 */
type Port = Pick<EgressPort, 'fetchJson'>;

/** 一个年份链接。 */
export interface YearLink {
  readonly year: number;
  /** 绝对地址。 */
  readonly url: string;
}

/** 专题页里增量表那一段的附件线索。 */
export interface AttachmentHint {
  /** 专题页里有没有「社会融资规模增量统计表」这一段；没有说明页面结构变了。 */
  readonly section: boolean;
  /** 这一段里的 Excel 直链；没有链接说明这一期还没发布。 */
  readonly url?: string;
}

/** 抓一个页面或附件，只按字节拿（HTML 与 Excel 都走同一条路）。 */
async function fetchBytes(port: Port, url: string, what: string): Promise<Uint8Array> {
  let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
  try {
    response = await port.fetchJson(url, {
      headers: { 'user-agent': USER_AGENT },
      binary: true,
    });
  } catch (error) {
    throw new PbcError('upstream-error', `${what}请求失败：${error instanceof Error ? error.message : String(error)}`);
  }
  if (response.status === 429) throw new PbcError('rate-limited', `${what}被上游限流（HTTP 429），请稍后再读。`);
  if (response.status === 404) throw new PbcError('not-covered', `${what}不存在（HTTP 404）。`);
  if (response.status < 200 || response.status >= 300) {
    throw new PbcError('upstream-error', `${what}返回 HTTP ${response.status}。`);
  }
  if (!(response.bytes instanceof Uint8Array) || response.bytes.byteLength === 0) {
    throw new PbcError('upstream-error', `${what}没有返回字节。`);
  }
  return response.bytes;
}

/** 页面是 UTF-8；只有附件才需要自己挑解析器。 */
function textOf(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes);
}

/** 锚点文本：去掉标签与空白。 */
function anchorTextOf(html: string): string {
  return html.replace(/<[^>]*>/g, '').replace(/\s+/g, '');
}

/** 绝对地址：页面里的链接都是根相对路径。 */
function absolute(href: string): string {
  return new URL(href, PBC_BASE).toString();
}

/** 遍历页面里的锚点。 */
function* anchorsOf(html: string): Generator<{ href: string; text: string }> {
  const pattern = /<a\b[^>]*href=['"]([^'"]+)['"][^>]*>([\s\S]*?)<\/a>/gi;
  for (const match of html.matchAll(pattern)) {
    yield { href: match[1] ?? '', text: anchorTextOf(match[2] ?? '') };
  }
}

/**
 * 统计数据首页里的「XXXX年统计数据」链接。
 * @param html - 首页 HTML。
 * @returns 按页面顺序的年份链接（同年重复只留第一个）。
 */
export function yearLinksOf(html: string): readonly YearLink[] {
  const links: YearLink[] = [];
  for (const anchor of anchorsOf(html)) {
    const match = /^(\d{4})年统计数据$/.exec(anchor.text);
    if (match === null) continue;
    const year = Number(match[1]);
    if (links.some((one) => one.year === year)) continue;
    links.push({ year, url: absolute(anchor.href) });
  }
  return links;
}

/** 首页里最近的一年（年份页不全时也按链接判断，不靠进程时钟）。 */
export function latestYearOf(links: readonly YearLink[]): number {
  if (links.length === 0) {
    throw new PbcError('upstream-error', '人民银行统计数据首页里没有「XXXX年统计数据」链接，页面结构可能变了。');
  }
  return Math.max(...links.map((one) => one.year));
}

/**
 * 年份页里的「社会融资规模」专题链接。
 * @param html - 年份页 HTML。
 * @returns 绝对地址；没有这一项时 undefined。
 */
export function topicUrlOf(html: string): string | undefined {
  for (const anchor of anchorsOf(html)) {
    if (anchor.text === '社会融资规模') return absolute(anchor.href);
  }
  return undefined;
}

/**
 * 专题页里「社会融资规模增量统计表」那一段的 Excel 附件。
 *
 * 同一页还有「存量」与「地区」两张表；只取增量表标题与存量表标题之间的那一段，
 * 否则会拿到别的表的附件。
 * @param html - 专题页 HTML。
 * @returns 这一段是否存在、以及它的 Excel 直链。
 */
export function attachmentOf(html: string): AttachmentHint {
  const start = html.indexOf('社会融资规模增量统计表');
  if (start < 0) return { section: false };
  const end = html.indexOf('社会融资规模存量统计表', start);
  const segment = html.slice(start, end < 0 ? undefined : end);
  const match = /href=['"]([^'"]+\.xlsx?)['"]/i.exec(segment);
  return match === null ? { section: true } : { section: true, url: absolute(match[1] ?? '') };
}

/**
 * 参数里的年份。
 * @param params - 调用方参数。
 * @returns 年份；缺省时 undefined（由首页最近一年补上）。
 * @throws PbcError `bad-args` 当参数不是整数年份或早于 2021 年。
 */
export function yearOf(params: Readonly<Record<string, unknown>>): number | undefined {
  const raw = params['year'];
  if (raw === undefined) return undefined;
  if (typeof raw !== 'number' || !Number.isInteger(raw)) {
    throw new PbcError('bad-args', 'year 必须是四位年份，如 2026。');
  }
  if (raw < FIRST_SUPPORTED_YEAR) {
    throw new PbcError(
      'bad-args',
      `只支持 ${FIRST_SUPPORTED_YEAR} 年起的现行版式：${raw} 年及更早是旧版式（表头与项目名合并在同一单元格、工作簿底部附历史区），本端点不解析。`,
    );
  }
  return raw;
}

/**
 * 造 `pbc:social-financing`。
 * @param options - 出站可注入（测试）。
 * @returns 只含这一个 dataset 的列表。
 */
export function pbcDatasets(options: { readonly fetch?: EgressPort['fetchJson'] } = {}): readonly DatasetProvider[] {
  const portOf = (port: Port): Port => (options.fetch === undefined ? port : { fetchJson: options.fetch });

  const socialFinancing: DatasetProvider = {
    id: SOCIAL_FINANCING_DATASET,
    title: { zh: '人民银行社会融资规模', en: 'PBC aggregate financing' },
    description: {
      zh: '社会融资规模增量（月度，亿元）：合计与人民币贷款、外币贷款、委托/信托贷款、未贴现承兑汇票、企业/政府债券、股票融资、ABS、贷款核销',
      en: 'Monthly aggregate financing to the real economy (100 million CNY) with its 11 components',
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: CACHE_TTL_MS,
    params: {
      year: {
        type: 'integer',
        minimum: FIRST_SUPPORTED_YEAR,
        description: `统计年份，缺省取官网最近一年（${FIRST_SUPPORTED_YEAR} 年起；更早是旧版式）`,
      },
    },
    async read(ctx) {
      const year = yearOf(ctx.params);
      const port = portOf(ctx.port);

      const index = textOf(await fetchBytes(port, PBC_STATS_INDEX, '人民银行统计数据首页'));
      const links = yearLinksOf(index);
      const wanted = year ?? latestYearOf(links);
      const yearLink = links.find((one) => one.year === wanted);
      if (yearLink === undefined) {
        throw new PbcError('not-covered', `人民银行统计数据首页里没有 ${wanted} 年（官网还没建那一年的栏目）。`);
      }

      const yearPage = textOf(await fetchBytes(port, yearLink.url, `${wanted} 年统计数据页`));
      const topicUrl = topicUrlOf(yearPage);
      if (topicUrl === undefined) {
        throw new PbcError('not-covered', `${wanted} 年统计数据页里没有「社会融资规模」专题，可能尚未发布。`);
      }

      const topicPage = textOf(await fetchBytes(port, topicUrl, `${wanted} 年社会融资规模专题`));
      const attachment = attachmentOf(topicPage);
      if (!attachment.section) {
        throw new PbcError('upstream-error', `${wanted} 年社会融资规模专题里没有「社会融资规模增量统计表」，页面结构可能变了。`);
      }
      if (attachment.url === undefined) {
        throw new PbcError('not-covered', `${wanted} 年的社会融资规模增量统计表还没有 Excel 附件。`);
      }

      const rows = parseSocialFinancing(
        await fetchBytes(port, attachment.url, `${wanted} 年社会融资规模增量表`),
        wanted,
      );
      if (rows.length === 0) {
        throw new PbcError('not-covered', `人民银行还没有发布 ${wanted} 年的社会融资规模增量。`);
      }
      return { year: wanted, rows } satisfies SocialFinancingPayload;
    },
  };

  const moneySupply: DatasetProvider = {
    id: MONEY_SUPPLY_DATASET,
    title: { zh: '货币供应量', en: 'Money supply' },
    description: {
      zh: '人民银行最新一期《金融统计数据报告》里的 M2 / M1 / M0 余额（万亿元）与同比（无参数，只读最新一期）',
      en: "M2/M1/M0 balances (trillion CNY) and YoY growth from the latest PBC financial statistics release",
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: CACHE_TTL_MS,
    async read(ctx) {
      const port = portOf(ctx.port);
      const listHtml = textOf(await fetchBytes(port, PBC_NEWS_INDEX, '人民银行新闻发布列表'));
      let href: string | undefined;
      for (const anchor of anchorsOf(listHtml)) {
        if (MONEY_REPORT_TITLE.test(anchor.text)) {
          href = anchor.href;
          break;
        }
      }
      if (href === undefined) {
        throw new PbcError('not-covered', '人民银行「新闻发布」首页里没有《金融统计数据报告》（尚未发布或已翻页）。');
      }
      const sourceUrl = absolute(href);
      const article = textOf(await fetchBytes(port, sourceUrl, '人民银行金融统计数据报告'));
      return parseMoneySupply(article, sourceUrl) satisfies MoneySupplyPayload;
    },
  };

  return [socialFinancing, moneySupply];
}
