/** 深交所 ETF 份额：分页、快照日期、行解析与错误码。全部走 fixture。 */

import { describe, expect, it } from 'vitest';
import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import {
  calendarUrl,
  daysInMonth,
  parseSharesPage,
  sharesUrl,
  shanghaiToday,
  szseDatasets,
} from '../src/host/datasets.ts';

const NOW = Date.parse('2026-12-04T10:00:00+08:00');

/** 报表响应里的一行。 */
function row(code: string, name: string, shares: string): Record<string, string> {
  return {
    sys_key: `<a href='http://fund.szse.cn/marketdata/trade/index.html?code=${code}' target='_blank'><u>${code}</u></a>`,
    jjjcurl: `<a href='http://fund.szse.cn/disclosurelist/index.html?stock=${code}&name=${name}' target='_blank' title=点击简称查询基金公告><u>${name}</u></a>`,
    jjlb: 'ETF',
    dqgm: `<a href='javascript:void(0);' a-param='/ShowReport/data?CATALOGID=fund_jjgm'>${shares}</a>`,
  };
}

/** 一页响应；始终带 tab2/tab3，钉住「按 tabkey 选 tab1」。 */
function page(
  subname: string,
  pagecount: number,
  recordcount: number,
  rows: readonly Record<string, string>[],
): unknown[] {
  return [
    { metadata: { tabkey: 'tab1', subname, pagecount, recordcount }, data: rows },
    { metadata: { tabkey: 'tab2', subname: '', pagecount: 0, recordcount: 0 }, data: [] },
    { metadata: { tabkey: 'tab3', subname: '', pagecount: 0, recordcount: 0 }, data: [] },
  ];
}

function providerOf(now: () => number = () => NOW): DatasetProvider {
  const provider = szseDatasets({ now })[0];
  if (provider === undefined) throw new Error('没有 szse:etf-shares');
  return provider;
}

function read(provider: DatasetProvider, params: Record<string, unknown>, fetchJson: EgressPort['fetchJson']): Promise<unknown> {
  const ctx = {
    params,
    port: { fetchJson },
    signal: new AbortController().signal,
  } as DatasetReadContext;
  return provider.read(ctx);
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return (error as { code?: string }).code;
  }
}

describe('szse:etf-shares', () => {
  it('按 PAGENO 翻完所有页并解析 HTML 单元格', async () => {
    const pages: Record<string, unknown> = {
      '1': page('2026-12-04', 2, 3, [row('158000', '港股通金融ETF鹏华', '2,192.58'), row('159915', '创业板ETF', '1,234.5')]),
      '2': page('2026-12-04', 2, 3, [row('159919', '沪深300ETF', '345.67')]),
    };
    const calls: Array<{ page: string; referer: string | undefined }> = [];
    const payload = await read(providerOf(), {}, async (url, init) => {
      const pageNo = new URL(url).searchParams.get('PAGENO') ?? '';
      calls.push({ page: pageNo, referer: init?.headers?.['Referer'] });
      return { status: 200, body: pages[pageNo] };
    }) as { date: string; total: number; rows: unknown[] };

    expect(calls.map((one) => one.page)).toEqual(['1', '2']);
    expect(calls[0]?.referer).toBe('https://fund.szse.cn/');
    expect(payload.date).toBe('2026-12-04');
    expect(payload.total).toBe(3);
    expect(payload.rows).toEqual([
      { code: '158000', name: '港股通金融ETF鹏华', fundCategory: 'ETF', shares10k: 2192.58 },
      { code: '159915', name: '创业板ETF', fundCategory: 'ETF', shares10k: 1234.5 },
      { code: '159919', name: '沪深300ETF', fundCategory: 'ETF', shares10k: 345.67 },
    ]);
  });

  it('最终行数不等于 recordcount 是 upstream-error', async () => {
    const pages: Record<string, unknown> = {
      '1': page('2026-12-04', 2, 4, [row('158000', '甲', '1')]),
      '2': page('2026-12-04', 2, 4, [row('159915', '乙', '2')]),
    };
    expect(await codeOf(read(providerOf(), {}, async (url) => ({
      status: 200,
      body: pages[new URL(url).searchParams.get('PAGENO') ?? ''],
    })))).toBe('upstream-error');
  });

  it('翻页途中快照变了是 upstream-error', async () => {
    const pages: Record<string, unknown> = {
      '1': page('2026-12-04', 2, 2, [row('158000', '甲', '1')]),
      '2': page('2026-12-03', 2, 2, [row('159915', '乙', '2')]),
    };
    expect(await codeOf(read(providerOf(), {}, async (url) => ({
      status: 200,
      body: pages[new URL(url).searchParams.get('PAGENO') ?? ''],
    })))).toBe('upstream-error');
  });

  it('请求日期不是快照日期是 not-covered（只有最新一天）', async () => {
    const error = await read(providerOf(), { date: '2026-12-03' }, async () => ({
      status: 200,
      body: page('2026-12-04', 1, 1, [row('158000', '甲', '1')]),
    })).catch((thrown: unknown) => thrown);
    expect((error as { code?: string }).code).toBe('not-covered');
    expect((error as Error).message).toContain('2026-12-04');
  });

  it('缺省日期是北京时间今天；与快照不符时 not-covered', async () => {
    const accepted = await read(providerOf(), {}, async () => ({
      status: 200,
      body: page('2026-12-04', 1, 1, [row('158000', '甲', '1')]),
    })) as { date: string };
    expect(accepted.date).toBe('2026-12-04');

    expect(await codeOf(read(providerOf(() => Date.parse('2026-12-05T10:00:00+08:00')), {}, async () => ({
      status: 200,
      body: page('2026-12-04', 1, 1, [row('158000', '甲', '1')]),
    })))).toBe('not-covered');
  });

  it('空快照返回空表（pagecount=0）', async () => {
    const payload = await read(providerOf(), {}, async () => ({
      status: 200,
      body: page('2026-12-04', 0, 0, []),
    })) as { date: string; total: number; rows: unknown[] };
    expect(payload).toEqual({ date: '2026-12-04', total: 0, rows: [] });
  });

  it('结构变化（不是数组 / 没有 tab1 / 代码坏）是 upstream-error', async () => {
    expect(await codeOf(read(providerOf(), {}, async () => ({ status: 200, body: { data: [] } })))).toBe('upstream-error');
    expect(await codeOf(read(providerOf(), {}, async () => ({
      status: 200,
      body: [{ metadata: { tabkey: 'tab2', subname: '', pagecount: 0, recordcount: 0 }, data: [] }],
    })))).toBe('upstream-error');
    expect(await codeOf(read(providerOf(), {}, async () => ({
      status: 200,
      body: page('2026-12-04', 1, 1, [{ ...row('158000', '甲', '1'), sys_key: '<a>无代码</a>' }]),
    })))).toBe('upstream-error');
  });

  it('429 折成 rate-limited，5xx 折成 upstream-error', async () => {
    const provider = providerOf();
    const limited = await read(provider, {}, async () => ({ status: 429, body: undefined })).catch((thrown: unknown) => thrown);
    expect(provider.classifyError?.(limited)).toBe('rate-limited');
    const broken = await read(provider, {}, async () => ({ status: 502, body: undefined })).catch((thrown: unknown) => thrown);
    expect(provider.classifyError?.(broken)).toBe('upstream-error');
  });

  it('日期形状不对是 bad-args', async () => {
    expect(await codeOf(read(providerOf(), { date: '2026/12/04' }, async () => ({ status: 200, body: page('2026-12-04', 0, 0, []) })))).toBe('bad-args');
  });
});

describe('辅助', () => {
  it('上海今天与 URL 构造', () => {
    expect(shanghaiToday(NOW)).toBe('2026-12-04');
    expect(sharesUrl(3)).toBe('https://fund.szse.cn/api/report/ShowReport/data?SHOWTYPE=JSON&CATALOGID=1000_lf&TABKEY=tab1&selectJjlb=ETF&PAGENO=3');
  });

  it('parseSharesPage 直接入口按 tab1 取行', () => {
    const parsed = parseSharesPage(page('2026-12-04', 1, 1, [row('158000', '甲', '1,000')]), 1);
    expect(parsed.rows).toEqual([{ code: '158000', name: '甲', fundCategory: 'ETF', shares10k: 1000 }]);
  });
});

/** 月历 provider（第二个 dataset）。 */
function calendarProvider(): DatasetProvider {
  const provider = szseDatasets({ now: () => NOW })[1];
  if (provider === undefined) throw new Error('没有 szse:trading-calendar');
  return provider;
}

/** 一个月的月历响应；`closed` 里的日期标休市，其余（周一到周五以外也照给）标开市。 */
function calendarOf(month: string, closed: readonly string[] = []): unknown {
  const total = daysInMonth(month) ?? 0;
  const data = [];
  for (let day = 1; day <= total; day += 1) {
    const date = `${month}-${String(day).padStart(2, '0')}`;
    data.push({ jyrq: date, jybz: closed.includes(date) ? '0' : '1' });
  }
  return { data, nowdate: '2026-12-04' };
}

describe('szse:trading-calendar', () => {
  it('缺省月份是北京时间当月，逐日解析开市标志', async () => {
    const calls: Array<{ url: string; referer: string | undefined }> = [];
    const payload = await read(calendarProvider(), {}, async (url, init) => {
      calls.push({ url, referer: init?.headers?.['Referer'] });
      return { status: 200, body: calendarOf('2026-12', ['2026-12-25']) };
    }) as { month: string; complete: boolean; days: unknown[]; openDays: number };

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(calendarUrl('2026-12'));
    expect(calls[0]?.referer).toBe('https://www.szse.cn/');
    expect(payload.month).toBe('2026-12');
    expect(payload.complete).toBe(true);
    expect(payload.days).toHaveLength(31);
    expect(payload.openDays).toBe(30);
    expect(payload.days[0]).toEqual({ date: '2026-12-01', isOpen: true });
    expect((payload.days[24] as { isOpen: boolean }).isOpen).toBe(false);
  });

  it('只返回一部分时 complete=false，不报错（未来月份）', async () => {
    const payload = await read(calendarProvider(), { month: '2027-01' }, async () => ({
      status: 200,
      body: { data: [{ jyrq: '2027-01-04', jybz: '1' }, { jyrq: '2027-01-05', jybz: '1' }] },
    })) as { complete: boolean; openDays: number; days: unknown[] };
    expect(payload.complete).toBe(false);
    expect(payload.openDays).toBe(2);
    expect(payload.days).toHaveLength(2);
  });

  it('空 data 是 not-covered（该月未公布）', async () => {
    expect(await codeOf(read(calendarProvider(), { month: '2027-02' }, async () => ({
      status: 200,
      body: { data: [] },
    })))).toBe('not-covered');
  });

  it('结构变化是 upstream-error：缺 data / 日期越界 / 重复 / 标志不认识', async () => {
    expect(await codeOf(read(calendarProvider(), { month: '2026-12' }, async () => ({
      status: 200,
      body: {},
    })))).toBe('upstream-error');
    expect(await codeOf(read(calendarProvider(), { month: '2026-12' }, async () => ({
      status: 200,
      body: { data: [{ jyrq: '2026-11-30', jybz: '1' }] },
    })))).toBe('upstream-error');
    expect(await codeOf(read(calendarProvider(), { month: '2026-12' }, async () => ({
      status: 200,
      body: { data: [{ jyrq: '2026-12-01', jybz: '1' }, { jyrq: '2026-12-01', jybz: '1' }] },
    })))).toBe('upstream-error');
    expect(await codeOf(read(calendarProvider(), { month: '2026-12' }, async () => ({
      status: 200,
      body: { data: [{ jyrq: '2026-12-01', jybz: '2' }] },
    })))).toBe('upstream-error');
  });

  it('month 写法不对是 bad-args；429 折 rate-limited', async () => {
    expect(await codeOf(read(calendarProvider(), { month: '2026-13' }, async () => ({
      status: 200,
      body: calendarOf('2026-12'),
    })))).toBe('bad-args');
    expect(await codeOf(read(calendarProvider(), { month: '2026/12' }, async () => ({
      status: 200,
      body: calendarOf('2026-12'),
    })))).toBe('bad-args');

    const provider = calendarProvider();
    const limited = await read(provider, {}, async () => ({ status: 429, body: undefined }))
      .catch((thrown: unknown) => thrown);
    expect(provider.classifyError?.(limited)).toBe('rate-limited');
  });
});
