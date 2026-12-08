// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { DatasetProvider, EgressPort } from 'dsh-invest';
import { fetchPage, nbsDatasets } from '../src/host/datasets.ts';
import { NBS_RELEASES_PAGE2_URL, NBS_RELEASES_URL, PMI_DATASET } from '../src/shared/pmi.ts';

/** 一次请求。 */
interface Call {
  readonly url: string;
}

/** 最新一期（2026-11）的文章地址。 */
const ARTICLE_URL = 'https://www.stats.gov.cn/sj/zxfb/202611/t20261130_1965955.html';
/** 上一期（2026-10）的文章地址，用于第二页列表。 */
const ARTICLE_URL_PREV = 'https://www.stats.gov.cn/sj/zxfb/202610/t20261031_1965718.html';

/** 列表页里的一条；`title` 决定它是不是 PMI。 */
function listPage(entries: ReadonlyArray<{ readonly href: string; readonly title: string }>): string {
  const rows = entries.map(
    (one) => `<li><a href="${one.href}" title="${one.title}">${one.title}</a></li>`,
  );
  return `<html><body><ul>${rows.join('')}</ul></body></html>`;
}

/** 文章页：标题 + 三个主指标 + 版式②的分档。 */
function articlePage(period: string): string {
  const [year, month] = period.split('-');
  return [
    `<html><head><title>${year}年${Number(month)}月中国采购经理指数运行情况 - 国家统计局</title></head><body>`,
    `<p><span>${Number(month)}月份，制造业采购经理指数（</span><span>PMI</span><span>）为</span><span>49.4%</span>。</p>`,
    '<p><span>非制造业商务活动指数为</span><span>49.7%</span>。</p>',
    '<p><span>综合PMI产出指数为</span><span>50.0%</span>。</p>',
    '<p>大型企业PMI为49.6%，比上月下降0.6个百分点；中、小型企业PMI分别为49.8%和47.8%。</p>',
    '</body></html>',
  ].join('');
}

/** 假出站面：按 URL 精确命中，未命中的一律 404。 */
function portOf(
  routes: ReadonlyArray<{ readonly url: string; readonly status?: number; readonly html?: string }>,
  calls: Call[],
): EgressPort {
  return {
    async fetchJson(url: string) {
      calls.push({ url });
      const hit = routes.find((one) => one.url === url);
      if (hit === undefined) return { status: 404, body: '' };
      return {
        status: hit.status ?? 200,
        body: hit.html ?? '',
        bytes: new TextEncoder().encode(hit.html ?? ''),
      };
    },
  } as unknown as EgressPort;
}

/** 唯一的数据面。 */
function pmiOf(): DatasetProvider {
  const found = nbsDatasets().find((one) => one.id === PMI_DATASET);
  if (found === undefined) throw new Error(`没有 ${PMI_DATASET}`);
  return found;
}

/** 读一次。 */
function read(port: EgressPort): Promise<unknown> {
  return pmiOf().read({ params: {}, port, signal: new AbortController().signal });
}

describe('nbs:pmi', () => {
  it('无参数：只声明一个 dataset', () => {
    const datasets = nbsDatasets();
    expect(datasets.map((one) => one.id)).toEqual([PMI_DATASET, 'nbs:cpi', 'nbs:ppi']);
    expect(datasets.every((one) => one.params === undefined)).toBe(true);
  });

  it('列表 → 文章：解析最新一期并带 sourceUrl', async () => {
    const calls: Call[] = [];
    const port = portOf([
      {
        url: NBS_RELEASES_URL,
        html: listPage([
          { href: './202612/t20261203_1966001.html', title: '2026年11月下旬流通领域重要生产资料市场价格变动情况' },
          { href: './202611/t20261130_1965955.html', title: '2026年11月中国采购经理指数运行情况' },
        ]),
      },
      { url: ARTICLE_URL, html: articlePage('2026-11') },
    ], calls);

    const payload = await read(port);
    expect(payload).toEqual({
      period: '2026-11',
      manufacturing: 49.4,
      nonManufacturing: 49.7,
      composite: 50,
      large: 49.6,
      medium: 49.8,
      small: 47.8,
      sourceUrl: ARTICLE_URL,
    });
    expect(calls.map((one) => one.url)).toEqual([NBS_RELEASES_URL, ARTICLE_URL]);
  });

  it('第一页没有就翻第二页', async () => {
    const calls: Call[] = [];
    const port = portOf([
      {
        url: NBS_RELEASES_URL,
        html: listPage([{ href: './202612/t20261203_1966001.html', title: '生产资料价格' }]),
      },
      {
        url: NBS_RELEASES_PAGE2_URL,
        html: listPage([{ href: './202610/t20261031_1965718.html', title: '2026年10月中国采购经理指数运行情况' }]),
      },
      { url: ARTICLE_URL_PREV, html: articlePage('2026-10') },
    ], calls);

    const payload = await read(port) as { period: string };
    expect(payload.period).toBe('2026-10');
    expect(calls.map((one) => one.url)).toEqual([NBS_RELEASES_URL, NBS_RELEASES_PAGE2_URL, ARTICLE_URL_PREV]);
  });

  it('两页都没有是 upstream-error，不折成「没有数据」', async () => {
    const calls: Call[] = [];
    const port = portOf([
      { url: NBS_RELEASES_URL, html: listPage([{ href: './x.html', title: '生产资料价格' }]) },
      { url: NBS_RELEASES_PAGE2_URL, html: listPage([{ href: './y.html', title: '居民消费价格' }]) },
    ], calls);

    await expect(read(port)).rejects.toMatchObject({ code: 'upstream-error' });
    expect(calls).toHaveLength(2);
  });

  it('列表 429 是 rate-limited', async () => {
    const port = portOf([{ url: NBS_RELEASES_URL, status: 429 }], []);
    await expect(read(port)).rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('文章 5xx 是 upstream-error', async () => {
    const port = portOf([
      {
        url: NBS_RELEASES_URL,
        html: listPage([{ href: './202611/t20261130_1965955.html', title: '2026年11月中国采购经理指数运行情况' }]),
      },
      { url: ARTICLE_URL, status: 503 },
    ], []);
    await expect(read(port)).rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('文章缺核心值是 upstream-error', async () => {
    const port = portOf([
      {
        url: NBS_RELEASES_URL,
        html: listPage([{ href: './202611/t20261130_1965955.html', title: '2026年11月中国采购经理指数运行情况' }]),
      },
      { url: ARTICLE_URL, html: '<html><body><p>综合PMI产出指数由制造业生产指数加权而成。</p></body></html>' },
    ], []);
    await expect(read(port)).rejects.toMatchObject({ code: 'upstream-error' });
  });
});

describe('fetchPage', () => {
  it('网络异常折成 upstream-error', async () => {
    const port = { fetchJson: async () => { throw new Error('boom'); } } as unknown as EgressPort;
    await expect(fetchPage(port, NBS_RELEASES_URL, '列表')).rejects.toMatchObject({ code: 'upstream-error' });
  });
});
