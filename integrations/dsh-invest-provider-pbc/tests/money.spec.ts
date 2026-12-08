// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `pbc:money-supply`：从《金融统计数据报告》正文取 M2 / M1 / M0。
 *
 * 2026 年的「统计数据」年份页没有货币供应量栏目，这条路是被迫的（见 README）。
 */

import { describe, expect, it } from 'vitest';
import type { DatasetProvider, EgressPort } from 'dsh-invest';
import { pbcDatasets } from '../src/host/datasets.ts';
import { PbcError, parseMoneySupply } from '../src/host/parse.ts';
import { MONEY_SUPPLY_DATASET } from '../src/shared/datasets.ts';

/** 真实正文的一句话（2026-10 报告），包一层 <p> 并插入 span 干扰。 */
function article(sentences: readonly string[]): string {
  return `<html><body>${sentences.map((one) => `<p>${one}</p>`).join('')}</body></html>`;
}

const REAL = article([
  '2026年10月金融统计数据报告',
  '三、广义货币增长7.1%10月末，广义货币(M2)余额359.06万亿元，同比增长7.1%。狭义货币(M1)余额116.9万亿元，同比增长4.4%。流通中货币(M0)余额15万亿元，同比增长10.7%。第十个月净投放现金9023亿元。',
]);

describe('parseMoneySupply', () => {
  it('三个口径的余额（万亿元）与同比', () => {
    const payload = parseMoneySupply(REAL, 'https://example.test/report.html');
    expect(payload).toEqual({
      period: '2026-10',
      m2BalanceWanYi: 359.06,
      m2YoyPct: 7.1,
      m1BalanceWanYi: 116.9,
      m1YoyPct: 4.4,
      m0BalanceWanYi: 15,
      m0YoyPct: 10.7,
      sourceUrl: 'https://example.test/report.html',
    });
  });

  it('下降折负数', () => {
    const payload = parseMoneySupply(article([
      '2025年6月金融统计数据报告',
      '广义货币(M2)余额330.2万亿元，同比下降0.5%。狭义货币(M1)余额70.1万亿元，同比下降3.2%。流通中货币(M0)余额12.8万亿元，同比增长8.1%。',
    ]), 'u');
    expect(payload.m2YoyPct).toBe(-0.5);
    expect(payload.m1YoyPct).toBe(-3.2);
    expect(payload.m0YoyPct).toBe(8.1);
  });

  it('缺口径 / 缺月份是 upstream-error', () => {
    expect(() => parseMoneySupply(article([
      '广义货币(M2)余额359.06万亿元，同比增长7.1%。流通中货币(M0)余额15万亿元，同比增长10.7%。',
    ]), 'u')).toThrow(PbcError);

    expect(() => parseMoneySupply(article([
      '广义货币(M2)余额359.06万亿元，同比增长7.1%。狭义货币(M1)余额116.9万亿元，同比增长4.4%。流通中货币(M0)余额15万亿元，同比增长10.7%。',
    ]), 'u')).toThrow(/YYYY年M月/);
  });
});

/** 假出站面：按 URL 分派字节。 */
function portOf(routes: ReadonlyArray<{ match: string; body: string }>): {
  port: EgressPort;
  urls: string[];
} {
  const urls: string[] = [];
  return {
    urls,
    port: {
      async fetchJson(url: string) {
        urls.push(url);
        const hit = routes.find((one) => url.includes(one.match));
        return {
          status: hit === undefined ? 404 : 200,
          body: undefined,
          bytes: new TextEncoder().encode(hit?.body ?? ''),
        };
      },
    } as unknown as EgressPort,
  };
}

const LIST = '<a href="./202611/t1.html">2026年10月金融统计数据报告</a>';

function provider(): DatasetProvider {
  const found = pbcDatasets().find((one) => one.id === MONEY_SUPPLY_DATASET);
  if (found === undefined) throw new Error('没有 pbc:money-supply');
  return found;
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return (error as { code?: string }).code;
  }
}

describe('pbc:money-supply', () => {
  it('列表页找到报告并解析', async () => {
    const { port, urls } = portOf([
      { match: 't1.html', body: REAL },
      { match: 'goutongjiaoliu', body: LIST },
    ]);
    const payload = await provider().read({
      params: {}, port, signal: new AbortController().signal,
    }) as { period: string; m2BalanceWanYi: number };
    expect(payload.period).toBe('2026-10');
    expect(payload.m2BalanceWanYi).toBe(359.06);
    expect(urls.some((one) => one.endsWith('t1.html'))).toBe(true);
  });

  it('列表页没有报告是 not-covered', async () => {
    const { port } = portOf([{ match: 'goutongjiaoliu', body: '<a href="./x.html">别的新闻</a>' }]);
    expect(await codeOf(provider().read({
      params: {}, port, signal: new AbortController().signal,
    }))).toBe('not-covered');
  });
});
