// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 三个月度 dataset 的取数：列表页 → 最新一篇对应文章 → 解析。
 *
 * 都没有参数。CPI / PPI / PMI 是月频，调用方只要「最新一期」；上游也没有稳定可查的
 * 历史接口，要历史只能按文章地址自己回溯。
 *
 * @module dsh-invest-provider-nbs/host/datasets
 */

import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  CACHE_TTL_MS,
  MIN_INTERVAL_MS,
  NBS_RELEASES_PAGE2_URL,
  NBS_RELEASES_URL,
  PMI_DATASET,
  USER_AGENT,
} from '../shared/pmi.ts';
import {
  CPI_DATASET,
  CPI_TITLE_KEYWORD,
  PPI_DATASET,
  PPI_TITLE_KEYWORD,
} from '../shared/prices.ts';
import {
  NbsError,
  decodeText,
  findReleaseHref,
  parseCpiArticle,
  parsePmiArticle,
  parsePpiArticle,
} from './parse.ts';

/** 出站面只用到 fetchJson。 */
type Port = Pick<EgressPort, 'fetchJson'>;

/** 两页列表：第一页 8 条，第二页 15 条。 */
const LIST_URLS = [NBS_RELEASES_URL, NBS_RELEASES_PAGE2_URL] as const;

/**
 * 读一页 HTML。
 *
 * 编码在这里定：上游响应头不写 charset，只能拿字节自己解（实测是 UTF-8）。
 * @param port - 出站面。
 * @param url - 页面地址。
 * @param what - 诊断用。
 * @returns 页面文本。
 * @throws NbsError `rate-limited` / `upstream-error`。
 */
export async function fetchPage(port: Port, url: string, what: string): Promise<string> {
  let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
  try {
    response = await port.fetchJson(url, {
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,*/*' },
      binary: true,
    });
  } catch (error) {
    throw new NbsError('upstream-error', `${what}请求失败：${error instanceof Error ? error.message : String(error)}`);
  }
  if (response.status === 429) throw new NbsError('rate-limited', `${what}被限流（HTTP 429），请稍后再读。`);
  if (response.status < 200 || response.status >= 300) {
    throw new NbsError('upstream-error', `${what}返回 HTTP ${response.status}。`);
  }
  return response.bytes === undefined
    ? (typeof response.body === 'string' ? response.body : '')
    : decodeText(response.bytes);
}

/**
 * 在「数据发布」最近两页里找最新一篇标题含 `keyword` 的文章并取回正文。
 *
 * 扫两页是必须的：CPI 与 PPI 同一天发布，第一页只留 8 条，先发的那个会被挤到第二页。
 * @param port - 出站面。
 * @param keyword - 标题关键词（数据集自己的判据）。
 * @param what - 文章页的诊断名。
 * @returns 正文与地址。
 * @throws NbsError `upstream-error` 两页都没有这篇文章。
 */
async function readLatestRelease(
  port: Port,
  keyword: string,
  what: string,
): Promise<{ readonly html: string; readonly url: string }> {
  for (const listUrl of LIST_URLS) {
    const listHtml = await fetchPage(port, listUrl, '统计局数据发布列表');
    const href = findReleaseHref(listHtml, keyword);
    if (href === undefined) continue;
    const url = new URL(href, listUrl).href;
    return { html: await fetchPage(port, url, what), url };
  }
  throw new NbsError('upstream-error', `统计局「数据发布」最近两页里没有标题含「${keyword}」的文章。`);
}

/**
 * 造数据面。
 * @returns dataset 列表。
 */
export function nbsDatasets(): readonly DatasetProvider[] {
  const pmi: DatasetProvider = {
    id: PMI_DATASET,
    title: { zh: '中国采购经理指数', en: 'China PMI' },
    description: {
      zh: '国家统计局最新一期制造业 / 非制造业 / 综合 PMI，另含大中小型企业分档（无参数，只读最新一期）',
      en: "NBS's latest China manufacturing, non-manufacturing and composite PMI, with the size-tier breakdown",
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: CACHE_TTL_MS,
    async read(ctx) {
      const { html, url } = await readLatestRelease(ctx.port, '采购经理指数', '统计局采购经理指数文章');
      return parsePmiArticle(html, url);
    },
  };

  const cpi: DatasetProvider = {
    id: CPI_DATASET,
    title: { zh: '居民消费价格指数', en: 'China CPI' },
    description: {
      zh: '国家统计局最新一期 CPI：全国同比 / 环比，另含城市、农村、食品、非食品、消费品、服务与年初至今平均（无参数，只读最新一期）',
      en: "NBS's latest CPI: national YoY/MoM plus urban, rural, food, non-food, consumer, service and year-to-date averages",
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: CACHE_TTL_MS,
    async read(ctx) {
      const { html, url } = await readLatestRelease(ctx.port, CPI_TITLE_KEYWORD, '统计局居民消费价格文章');
      return parseCpiArticle(html, url);
    },
  };

  const ppi: DatasetProvider = {
    id: PPI_DATASET,
    title: { zh: '工业生产者出厂价格指数', en: 'China PPI' },
    description: {
      zh: '国家统计局最新一期 PPI：出厂价格与购进价格的同比 / 环比，另含年初至今平均（无参数，只读最新一期）',
      en: "NBS's latest PPI: ex-factory and purchase prices, YoY/MoM plus year-to-date averages",
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: CACHE_TTL_MS,
    async read(ctx) {
      const { html, url } = await readLatestRelease(ctx.port, PPI_TITLE_KEYWORD, '统计局工业生产者价格文章');
      return parsePpiArticle(html, url);
    },
  };

  return [pmi, cpi, ppi];
}
