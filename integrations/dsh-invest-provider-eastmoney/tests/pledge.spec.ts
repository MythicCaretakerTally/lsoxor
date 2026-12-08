// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `eastmoney:pledge`：中国结算周度质押统计的载荷契约。
 *
 * 两个入口共用一张报表：按个股读历史，或按统计日读全市场（缺省最近一期）。
 * 最容易错的两处是「把 ticker 与 date 一起给」被静默忽略一个，以及把
 * 「那天不是统计日」报成源坏了。
 *
 * @module tests/pledge
 */

import { describe, expect, it } from 'vitest';
import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import { eastmoneyDatasetProviders } from '../src/host/datasets.ts';
import { PLEDGE_DATASET } from '../src/shared/datasets.ts';

/** 数据中心的一页响应。 */
function datacenterBody(rows: readonly Record<string, unknown>[], count = rows.length): unknown {
  return { success: true, code: 0, result: { data: rows, count, pages: 1 } };
}

/** 一行质押统计。 */
function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    TRADE_DATE: '2026-12-04 00:00:00',
    SECURITY_CODE: '600519',
    SECURITY_NAME_ABBR: '贵州茅台',
    INDUSTRY: '酿酒行业',
    PLEDGE_RATIO: 1.25,
    REPURCHASE_BALANCE: 100,
    PLEDGE_MARKET_CAP: 1_500_000,
    PLEDGE_DEAL_NUM: 3,
    REPURCHASE_UNLIMITED_BALANCE: 60,
    REPURCHASE_LIMITED_BALANCE: 40,
    ...overrides,
  };
}

function provider(): DatasetProvider {
  const found = eastmoneyDatasetProviders().find((one) => one.id === PLEDGE_DATASET);
  if (found === undefined) throw new Error('没有 eastmoney:pledge');
  return found;
}

function read(params: Record<string, unknown>, port: EgressPort): Promise<unknown> {
  const ctx: DatasetReadContext = { params, port, signal: new AbortController().signal };
  return provider().read(ctx);
}

/** 按 URL 分派响应的出站替身。 */
function routedPort(resolve: (url: string) => { status?: number; body: unknown }): {
  port: EgressPort;
  urls: string[];
} {
  const urls: string[] = [];
  return {
    urls,
    port: {
      async fetchJson(url: string) {
        urls.push(url);
        const { status = 200, body } = resolve(url);
        return { status, body };
      },
    } as unknown as EgressPort,
  };
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return (error as { code?: string }).code;
  }
}

describe('eastmoney:pledge', () => {
  it('按个股读历史：过滤代码、按统计日倒序、字段映射', async () => {
    const { port, urls } = routedPort(() => ({
      body: datacenterBody([row(), row({ TRADE_DATE: '2026-11-27 00:00:00', PLEDGE_RATIO: 1.2 })]),
    }));
    const payload = await read({ ticker: '600519' }, port) as {
      ticker: string;
      rows: Array<Record<string, unknown>>;
    };

    const url = new URL(urls[0]!);
    expect(url.searchParams.get('reportName')).toBe('RPT_CSDC_LIST');
    expect(url.searchParams.get('filter')).toBe('(SECURITY_CODE="600519")');
    expect(url.searchParams.get('sortColumns')).toBe('TRADE_DATE');
    expect(url.searchParams.get('sortTypes')).toBe('-1');
    expect(payload.ticker).toBe('600519');
    expect(payload.rows[0]).toEqual({
      date: '2026-12-04',
      ticker: '600519',
      name: '贵州茅台',
      industry: '酿酒行业',
      pledgeRatioPct: 1.25,
      pledgedShares10k: 100,
      pledgedMarketCap10k: 1_500_000,
      dealCount: 3,
      unrestrictedShares10k: 60,
      restrictedShares10k: 40,
    });
    expect(payload.rows).toHaveLength(2);
  });

  it('全市场缺省：先问最近统计日，再按该日取，limit 生效', async () => {
    const { port, urls } = routedPort((url) => {
      const filter = new URL(url).searchParams.get('filter') ?? '';
      if (filter === '') {
        return { body: datacenterBody([row({ TRADE_DATE: '2026-12-04 00:00:00' })]) };
      }
      return {
        body: datacenterBody([
          row({ SECURITY_CODE: '000001', PLEDGE_RATIO: 9.9 }),
          row({ SECURITY_CODE: '600519', PLEDGE_RATIO: 1.25 }),
        ]),
      };
    });
    const payload = await read({ limit: 1 }, port) as {
      date: string;
      rows: Array<{ ticker: string }>;
    };

    expect(urls).toHaveLength(2);
    const second = new URL(urls[1]!);
    expect(second.searchParams.get('filter')).toBe("(TRADE_DATE='2026-12-04')");
    // 排序必须带代码，否则比例并列时翻页不稳。
    expect(second.searchParams.get('sortColumns')).toBe('PLEDGE_RATIO,SECURITY_CODE');
    expect(payload.date).toBe('2026-12-04');
    expect(payload.rows).toEqual([expect.objectContaining({ ticker: '000001' })]);
  });

  it('指定统计日且上游回空：not-covered（那天本来就没有数据）', async () => {
    const { port } = routedPort(() => ({ body: { success: true, code: 0, result: null } }));
    expect(await codeOf(read({ date: '2026-12-03' }, port))).toBe('not-covered');
  });

  it('ticker 与 date 同时给是 bad-args；北交所是 not-covered', async () => {
    const { port } = routedPort(() => ({ body: datacenterBody([row()]) }));
    expect(await codeOf(read({ ticker: '600519', date: '2026-12-04' }, port))).toBe('bad-args');
    expect(await codeOf(read({ ticker: '920982' }, port))).toBe('not-covered');
    expect(await codeOf(read({ ticker: '6005190' }, port))).toBe('bad-args');
  });

  it('无限售 + 限售 ≠ 合计是 upstream-error', async () => {
    const { port } = routedPort(() => ({
      body: datacenterBody([row({ REPURCHASE_UNLIMITED_BALANCE: 10, REPURCHASE_LIMITED_BALANCE: 10 })]),
    }));
    expect(await codeOf(read({ ticker: '600519' }, port))).toBe('upstream-error');
  });

  it('返回的统计日与请求的不符是 upstream-error', async () => {
    const { port } = routedPort(() => ({
      body: datacenterBody([row({ TRADE_DATE: '2026-11-27 00:00:00' })]),
    }));
    expect(await codeOf(read({ date: '2026-12-04' }, port))).toBe('upstream-error');
  });
});
