/**
 * 东财事件类 dataset（业绩预告 / 机构调研 / 股东增减持 / 股票回购）的载荷契约。
 *
 * 这一层不碰网络：`EgressPort.fetchJson` 是替身，上游行是 fixture。最贵的错误是
 * **把「一次预告拆成多行」合并掉**（净利润会被营收覆盖）、**把缺的字段写成 0**、
 * **把带符号的变动股数取绝对值**（减持会变成增持）。
 *
 * @module tests/event-datasets
 */

import { describe, expect, it } from 'vitest';
import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import { eastmoneyDatasetProviders } from '../src/host/datasets.ts';
import {
  BUYBACK_DATASET,
  EARNINGS_FORECAST_DATASET,
  HOLDER_TRADES_DATASET,
  INSTITUTION_SURVEY_DATASET,
} from '../src/shared/datasets.ts';

/** 东财数据中心的一页响应。 */
function datacenterBody(rows: readonly Record<string, unknown>[], count = rows.length): unknown {
  return { success: true, code: 0, result: { data: rows, count, pages: 1 } };
}

/** 记下每次请求 URL 的出站替身。 */
function fakePort(body: unknown, status = 200): {
  port: EgressPort;
  urls: string[];
} {
  const urls: string[] = [];
  return {
    urls,
    port: {
      async fetchJson(url: string) {
        urls.push(url);
        return { status, body };
      },
    } as unknown as EgressPort,
  };
}

function read(provider: DatasetProvider, params: Record<string, unknown>, port: EgressPort): Promise<unknown> {
  const ctx: DatasetReadContext = { params, port, signal: new AbortController().signal };
  return provider.read(ctx);
}

function providerOf(id: string): DatasetProvider {
  const found = eastmoneyDatasetProviders().find((one) => one.id === id);
  if (found === undefined) throw new Error(`没有 dataset ${id}`);
  return found;
}

describe('eastmoney:earnings-forecast', () => {
  const fixture = datacenterBody([
    {
      SECURITY_CODE: '301639',
      SECURITY_NAME_ABBR: '优邦科技',
      NOTICE_DATE: '2026-12-02 00:00:00',
      REPORT_DATE: '2026-12-31 00:00:00',
      PREDICT_FINANCE: '净利润',
      PREDICT_TYPE: '略增',
      PREDICT_AMT_LOWER: 131117100,
      PREDICT_AMT_UPPER: 131117100,
      ADD_AMP_LOWER: 21.14,
      ADD_AMP_UPPER: 21.14,
      PREYEAR_SAME_PERIOD: 10823,
      CHANGE_REASON_EXPLAIN: null,
    },
    {
      SECURITY_CODE: '301639',
      SECURITY_NAME_ABBR: '优邦科技',
      NOTICE_DATE: '2026-12-02 00:00:00',
      REPORT_DATE: '2026-12-31 00:00:00',
      PREDICT_FINANCE: '营业收入',
      PREDICT_TYPE: '略增',
      PREDICT_AMT_LOWER: 5e8,
    },
  ]);

  it('同一只票的两个指标各占一行，不合并', async () => {
    const { port } = fakePort(fixture);
    const payload = await read(providerOf(EARNINGS_FORECAST_DATASET), {}, port) as {
      count: number;
      rows: Array<Record<string, unknown>>;
    };
    expect(payload.count).toBe(2);
    expect(payload.rows.map((one) => one['indicator'])).toEqual(['净利润', '营业收入']);
  });

  it('缺的字段不出现（不写成 0）', async () => {
    const { port } = fakePort(fixture);
    const payload = await read(providerOf(EARNINGS_FORECAST_DATASET), {}, port) as {
      rows: Array<Record<string, unknown>>;
    };
    const revenue = payload.rows[1]!;
    expect(revenue).not.toHaveProperty('changePctLower');
    expect(revenue).not.toHaveProperty('reason');
    expect(revenue).toMatchObject({ amountLower: 5e8, ticker: '301639' });
  });

  it('reportDate 进上游 filter，日期格式不对报 bad-args', async () => {
    const good = fakePort(fixture);
    await read(providerOf(EARNINGS_FORECAST_DATASET), { reportDate: '2026-09-30' }, good.port);
    expect(decodeURIComponent(good.urls[0] ?? '')).toContain("(REPORT_DATE='2026-09-30')");

    const bad = fakePort(fixture);
    await expect(read(providerOf(EARNINGS_FORECAST_DATASET), { reportDate: '2026/09/30' }, bad.port))
      .rejects.toMatchObject({ code: 'bad-args' });
  });
});

describe('eastmoney:institution-survey', () => {
  const fixture = datacenterBody([
    {
      SECURITY_CODE: '600350',
      SECURITY_NAME_ABBR: '山东高速',
      NOTICE_DATE: '2026-12-05 00:00:00',
      RECEIVE_START_DATE: '2026-12-04 00:00:00',
      RECEIVE_END_DATE: null,
      SUM: 12,
      RECEIVE_WAY_EXPLAIN: '2026年投资者开放日活动',
      RECEIVE_PLACE: '济南',
      RECEIVE_OBJECT: '长江证券',
      ORG_TYPE: null,
    },
  ]);

  it('机构名与家数都进载荷；ticker / 日期进 filter', async () => {
    const { port, urls } = fakePort(fixture);
    const payload = await read(
      providerOf(INSTITUTION_SURVEY_DATASET),
      { ticker: '600350', from: '2026-12-01', to: '2026-12-05' },
      port,
    ) as { rows: Array<Record<string, unknown>> };
    expect(payload.rows[0]).toMatchObject({
      ticker: '600350',
      orgCount: 12,
      orgName: '长江证券',
      surveyStart: '2026-12-04',
    });
    expect(payload.rows[0]).not.toHaveProperty('orgType');
    const query = decodeURIComponent(urls[0] ?? '');
    expect(query).toContain('(SECURITY_CODE="600350")');
    expect(query).toContain("(NOTICE_DATE>='2026-12-01')");
    expect(query).toContain('(IS_SOURCE="1")');
  });

  it('from 晚于 to 报 bad-args', async () => {
    const { port } = fakePort(fixture);
    await expect(read(
      providerOf(INSTITUTION_SURVEY_DATASET),
      { from: '2026-12-05', to: '2026-12-01' },
      port,
    )).rejects.toMatchObject({ code: 'bad-args' });
  });
});

describe('eastmoney:holder-trades', () => {
  const fixture = datacenterBody([
    {
      SECURITY_CODE: '000402',
      SECURITY_NAME_ABBR: '金融街',
      HOLDER_NAME: '和谐健康保险股份有限公司',
      DIRECTION: '减持',
      CHANGE_NUM: 2448.6,
      CHANGE_NUM_SYMBOL: -2448.6,
      AFTER_CHANGE_RATE: 0.819222958111,
      CHANGE_FREE_RATIO: 0.82,
      AFTER_HOLDER_NUM: 17625.0157,
      HOLD_RATIO: 5.9,
      TRADE_AVERAGE_PRICE: null,
      MARKET: '二级市场',
      START_DATE: '2026-12-01 00:00:00',
      END_DATE: '2026-12-03 00:00:00',
      NOTICE_DATE: '2026-12-05 00:00:00',
    },
  ]);

  it('变动股数保留负号，AFTER_CHANGE_RATE 落在 changePctTotal', async () => {
    const { port, urls } = fakePort(fixture);
    const payload = await read(providerOf(HOLDER_TRADES_DATASET), { direction: '减持' }, port) as {
      rows: Array<Record<string, unknown>>;
    };
    expect(payload.rows[0]).toMatchObject({
      ticker: '000402',
      direction: '减持',
      changeShares10k: -2448.6,
      changePctTotal: 0.819222958111,
      channel: '二级市场',
      startDate: '2026-12-01',
    });
    expect(payload.rows[0]).not.toHaveProperty('avgPrice');
    expect(decodeURIComponent(urls[0] ?? '')).toContain('(DIRECTION="减持")');
  });

  it('direction 只认增持 / 减持', async () => {
    const { port } = fakePort(fixture);
    await expect(read(providerOf(HOLDER_TRADES_DATASET), { direction: '买入' }, port))
      .rejects.toMatchObject({ code: 'bad-args' });
  });
});

describe('eastmoney:buyback', () => {
  const fixture = datacenterBody([
    {
      DIM_SCODE: '688001',
      SECURITYSHORTNAME: '华兴源创',
      REPURPROGRESS: '004',
      REPURSTARTDATE: '2026-11-25 00:00:00',
      REPURENDDATE: '2027-11-25 00:00:00',
      REPURPRICECAP: 25,
      REPURNUMLOWER: 4000000,
      REPURNUMCAP: 8000000,
      REPURAMOUNTLOWER: 1e8,
      REPURAMOUNTLIMIT: 2e8,
      REPURNUM: 1200000,
      REPURAMOUNT: 2.9e7,
      UPDATEDATE: '2026-12-02 00:00:00',
      REPUROBJECTIVE: '用于股权激励',
    },
    {
      DIM_SCODE: '600519',
      SECURITYSHORTNAME: '贵州茅台',
      REPURPROGRESS: '007',
    },
  ]);

  it('进度码翻成进度名，认不出的码只留原码', async () => {
    const { port } = fakePort(fixture);
    const payload = await read(providerOf(BUYBACK_DATASET), {}, port) as {
      rows: Array<Record<string, unknown>>;
    };
    expect(payload.rows.find((one) => one['ticker'] === '688001')).toMatchObject({
      progress: '实施中',
      progressCode: '004',
      priceCap: 25,
      doneShares: 1200000,
    });
    const unknown = payload.rows.find((one) => one['ticker'] === '600519')!;
    expect(unknown).not.toHaveProperty('progress');
    expect(unknown).toMatchObject({ progressCode: '007' });
  });

  it('progress 参数按名字换成码，不认识的名字报 bad-args', async () => {
    const good = fakePort(fixture);
    await read(providerOf(BUYBACK_DATASET), { progress: '实施中' }, good.port);
    expect(decodeURIComponent(good.urls[0] ?? '')).toContain('(REPURPROGRESS="004")');

    const bad = fakePort(fixture);
    await expect(read(providerOf(BUYBACK_DATASET), { progress: '已注销' }, bad.port))
      .rejects.toMatchObject({ code: 'bad-args' });
  });
});

describe('空结果是空', () => {
  it('上游 9201 时返回空表，不是错误', async () => {
    const { port } = fakePort({ success: false, code: 9201, message: '返回数据为空' });
    const payload = await read(providerOf(EARNINGS_FORECAST_DATASET), {}, port) as {
      count: number;
      rows: unknown[];
    };
    expect(payload).toEqual({ count: 0, rows: [] });
  });
});
