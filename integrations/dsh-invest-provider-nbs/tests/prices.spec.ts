// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `nbs:cpi` / `nbs:ppi`：正文切段、涨跌折符号、缺口径不编 0、以及「CPI 与 PPI 同天
 * 发布时，第二个会被挤到列表第二页」。
 */

import { describe, expect, it } from 'vitest';
import type { DatasetProvider, EgressPort } from 'dsh-invest';
import { nbsDatasets } from '../src/host/datasets.ts';
import { NbsError, parseCpiArticle, parsePpiArticle } from '../src/host/parse.ts';
import type { CpiPayload, PpiPayload } from '../src/shared/prices.ts';

/**
 * 把正文切成多个 `<span>`：真站就是这么排的，标签换空格后「（ PMI ）」那类空格坑
 * 在 CPI 上换成了「0.7 %%」，所以解析前必须整段删空白。
 */
function article(paragraphs: readonly string[]): string {
  const body = paragraphs
    .map((one) => `<p>${one.split('').map((char) => `<span>${char}</span>`).join('')}</p>`)
    .join('\n');
  return `<!DOCTYPE html><html><head><title>t</title></head><body>${body}</body></html>`;
}

/** 2026-10 的真实版式（2026-11-09 抓取；分项与表头都在）。 */
const CPI_TEXT = [
  '2026年10月份，全国居民消费价格同比上涨0.7%。其中，城市上涨0.7%，农村上涨0.7%；食品价格下降2.9%，非食品价格上涨1.5%；消费品价格上涨0.8%，服务价格上涨0.7%。1—10月平均，全国居民消费价格比上年同期上涨0.9%。',
  '10月份，全国居民消费价格环比持平。其中，城市持平，农村下降0.1%；食品价格下降1.0%，非食品价格上涨0.2%；消费品价格下降0.1%，服务价格上涨0.1%。',
  '一、各类商品及服务价格同比变动情况',
  '10月份，食品烟酒及在外餐饮类价格同比下降1.6%，影响CPI（居民消费价格指数）下降约0.48个百分点。',
];

/** 2026-10 的真实版式。 */
const PPI_TEXT = [
  '2026年10月份，全国工业生产者出厂价格同比上涨5.7%，环比上涨0.7%。工业生产者购进价格同比上涨7.9%，环比上涨1.1%。1—10月平均，工业生产者出厂价格比上年同期上涨2.7%，工业生产者购进价格上涨4.0%。',
  '一、工业生产者价格同比变动情况',
  '10月份，工业生产者出厂价格中，生产资料价格同比上涨7.4%，影响工业生产者出厂价格总水平上涨约5.77个百分点。其中，食品价格下降1.6%。',
];

describe('parseCpiArticle', () => {
  it('同比与环比分开切；分项只在同比段取（环比段是另一个数）', () => {
    const payload = parseCpiArticle(article(CPI_TEXT), 'https://example.test/cpi.html');
    expect(payload).toEqual({
      period: '2026-10',
      yoy: 0.7,
      mom: 0,
      urbanYoy: 0.7,
      ruralYoy: 0.7,
      foodYoy: -2.9,
      nonFoodYoy: 1.5,
      consumerYoy: 0.8,
      serviceYoy: 0.7,
      averageYoy: 0.9,
      sourceUrl: 'https://example.test/cpi.html',
    } satisfies CpiPayload);
  });

  it('下降折成负数；持平是 0 而不是缺失', () => {
    const text = [
      '2026年6月份，全国居民消费价格同比下降0.3%。其中，城市下降0.2%，农村下降0.5%；食品价格上涨1.2%，非食品价格持平；消费品价格下降0.6%，服务价格上涨0.4%。1—6月平均，全国居民消费价格比上年同期上涨0.2%。',
      '6月份，全国居民消费价格环比上涨0.1%。',
    ];
    const payload = parseCpiArticle(article(text), 'https://example.test/cpi.html');
    expect(payload.yoy).toBe(-0.3);
    expect(payload.foodYoy).toBe(1.2);
    expect(payload.nonFoodYoy).toBe(0);
    expect(payload.serviceYoy).toBe(0.4);
  });

  it('缺主口径是 upstream-error，不折成 null', () => {
    expect(() => parseCpiArticle(article(['2026年10月份，全国居民消费价格同比上涨0.7%。']), 'u'))
      .toThrow(NbsError);
    expect(() => parseCpiArticle('<html></html>', 'u')).toThrow(/正文为空/);
  });
});

describe('parsePpiArticle', () => {
  it('出厂价与购进价各自取同比 / 环比，年初至今平均单独一句', () => {
    const payload = parsePpiArticle(article(PPI_TEXT), 'https://example.test/ppi.html');
    expect(payload).toEqual({
      period: '2026-10',
      exFactoryYoy: 5.7,
      exFactoryMom: 0.7,
      purchaseYoy: 7.9,
      purchaseMom: 1.1,
      averageExFactoryYoy: 2.7,
      averagePurchaseYoy: 4.0,
      sourceUrl: 'https://example.test/ppi.html',
    } satisfies PpiPayload);
  });

  it('购进价的同比不会被「购进价格上涨4.0%」（平均那句）顶掉', () => {
    const text = [
      '2026年3月份，全国工业生产者出厂价格同比下降2.5%，环比下降0.2%。工业生产者购进价格同比下降3.1%，环比下降0.4%。1—3月平均，工业生产者出厂价格比上年同期下降2.2%，工业生产者购进价格下降2.9%。',
    ];
    const payload = parsePpiArticle(article(text), 'u');
    expect(payload.purchaseYoy).toBe(-3.1);
    expect(payload.purchaseMom).toBe(-0.4);
    expect(payload.averagePurchaseYoy).toBe(-2.9);
  });

  it('缺出厂价的环比是 upstream-error', () => {
    expect(() => parsePpiArticle(article(['2026年10月份，全国工业生产者出厂价格同比上涨5.7%。']), 'u'))
      .toThrow(/环比/);
  });
});

/** 按 URL 分派的假出站面。 */
function portOf(routes: ReadonlyArray<{ match: string; body: string }>): {
  port: EgressPort;
  calls: Array<{ url: string; binary?: boolean }>;
} {
  const calls: Array<{ url: string; binary?: boolean }> = [];
  return {
    calls,
    port: {
      async fetchJson(url: string, init?: { binary?: boolean }) {
        calls.push(init?.binary === true ? { url, binary: true } : { url });
        const hit = routes.find((one) => url.includes(one.match));
        if (hit === undefined) return { status: 404, body: '<html>404</html>' };
        return { status: 200, body: undefined, bytes: new TextEncoder().encode(hit.body) };
      },
    } as unknown as EgressPort,
  };
}

function providerOf(id: string): DatasetProvider {
  const found = nbsDatasets().find((one) => one.id === id);
  if (found === undefined) throw new Error(`没有 ${id}`);
  return found;
}

const LIST_PMI = '<a href="./202611/t1.html">2026年11月中国采购经理指数运行情况</a>';
const LIST_CPI = '<a href="./202611/t2.html">2026年10月份居民消费价格同比上涨0.7%</a>';
const LIST_PPI = '<a href="./202611/t3.html">2026年10月份工业生产者出厂价格同比上涨5.7% 环比上涨0.7%</a>';

describe('nbs:cpi / nbs:ppi 取数', () => {
  it('CPI 在第一页就命中', async () => {
    const { port, calls } = portOf([
      { match: 't2.html', body: article(CPI_TEXT) },
      { match: 'zxfb/index_1.html', body: LIST_PMI + LIST_PPI },
      { match: '/sj/zxfb/', body: LIST_PMI + LIST_CPI },
    ]);
    const payload = await providerOf('nbs:cpi').read({
      params: {}, port, signal: new AbortController().signal,
    }) as CpiPayload;
    expect(payload.period).toBe('2026-10');
    expect(calls.map((one) => one.url.split('/').slice(-1)[0])).toEqual(['', 't2.html']);
    expect(calls.every((one) => one.binary === true)).toBe(true);
  });

  it('PPI 被 CPI 挤到第二页时也能找到', async () => {
    const { port, calls } = portOf([
      { match: 't3.html', body: article(PPI_TEXT) },
      { match: 'index_1.html', body: LIST_PMI + LIST_PPI },
      { match: '/sj/zxfb/', body: LIST_PMI + LIST_CPI },
    ]);
    const payload = await providerOf('nbs:ppi').read({
      params: {}, port, signal: new AbortController().signal,
    }) as PpiPayload;
    expect(payload.exFactoryYoy).toBe(5.7);
    expect(calls.some((one) => one.url.includes('index_1.html'))).toBe(true);
    expect(calls.some((one) => one.url.includes('t3.html'))).toBe(true);
  });

  it('两页都没有这篇文章是 upstream-error', async () => {
    const { port } = portOf([
      { match: 'index_1.html', body: LIST_PMI },
      { match: '/sj/zxfb/', body: LIST_PMI },
    ]);
    await expect(providerOf('nbs:ppi').read({
      params: {}, port, signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'upstream-error' });
  });
});
