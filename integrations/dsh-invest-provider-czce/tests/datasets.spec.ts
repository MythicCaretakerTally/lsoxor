// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { DatasetProvider, EgressPort } from 'dsh-invest';
import { candidatesOf, czceDatasets, dailyUrl, optionUrl, rankUrl, shanghaiToday, shiftDay } from '../src/host/datasets.ts';

interface Call {
  readonly url: string;
}

const TITLE = '\t\t\t\t\t郑州商品交易所期货每日行情表(2026-11-27)';
const FUTURES_HEADER = '合约代码|昨结算    |今开盘    |最高价    |最低价    |今收盘    |今结算    |涨跌1    |涨跌2    |成交量(手)|持仓量    |增减量    |成交额(万元)|交割结算价';
const AP612 = 'AP612 |6,925.00  |6,959.00  |7,050.00  |6,951.00  |7,009.00  |7,007.00  |84.00    |82.00    |433       |475       |-190      |3,034.06    |';
const CF701 = 'CF701 |15,450.00 |15,460.00 |15,610.00 |15,400.00 |15,560.00 |15,555.00 |105.00   |100.00   |1,000     |2,000     |10        |1,000.00    |';

/** 一天的期货日行情。 */
const DAILY = [TITLE, FUTURES_HEADER, AP612, CF701].join('\n');

/** 一天的期权日行情。 */
const OPTION_TITLE = '\t\t\t\t\t郑州商品交易所期权每日行情表(2026-11-27)';
const OPTION_HEADER = '合约代码  |昨结算    |今开盘    |最高价    |最低价    |今收盘    |今结算    |涨跌1     |涨跌2     |成交量(手)|持仓量    |增减量    |成交额(万元)|DELTA     |隐含波动率|行权量';
const AP_CALL = 'AP703C4500|1,214.50  |0.00      |0.00      |0.00      |0.00      |1,212.50  |-2.00     |-2.00     |0         |0         |0         |0.00        |0.9378    |39.33     |0';
const CF_CALL = 'CF703C15000|800.00    |0.00      |0.00      |0.00      |0.00      |810.00    |-1.00     |-1.00     |0         |0         |0         |0.00        |0.9100    |25.00     |0';
const OPTIONS = [OPTION_TITLE, OPTION_HEADER, AP_CALL, CF_CALL].join('\n');

/** 一天的排名（品种段 + 合约段）。 */
const RANK_TITLE = '\t\t\t\t\t郑州商品交易所期货持仓排名表(2026-11-27)';
const RANK_HEADER = '名次  |会员简称        |交易量（手）|增减量    |会员简称        |持买仓量  |增减量    |会员简称        |持卖仓量  |增减量';
const RANK = [
  RANK_TITLE,
  '品种：苹果AP              日期：2026-11-27',
  RANK_HEADER,
  '1     |A              |76,711      |-36,471   |B              |18,160     |-5,206    |C              |15,079     |-3,733',
  '合计  |               |400,706     |-270,826  |               |133,454    |-17,775   |               |',
  '合约：AP612              日期：2026-11-27',
  RANK_HEADER,
  '1     |D              |30,000      |-1,000    |E              |9,000      |-500      |F              |8,000      |-400',
].join('\n');

/** 假出站面：按 URL 片段命中；未命中一律 404。 */
function portOf(
  routes: ReadonlyArray<{ readonly match: string; readonly status?: number; readonly text?: string }>,
  calls: Call[],
): EgressPort {
  return {
    async fetchJson(url: string) {
      calls.push({ url });
      const hit = routes.find((one) => url.includes(one.match));
      if (hit === undefined) return { status: 404, body: undefined };
      return { status: hit.status ?? 200, body: undefined, bytes: new TextEncoder().encode(hit.text ?? '') };
    },
  } as unknown as EgressPort;
}

/** 取一个 dataset。 */
function datasetOf(id: string, options: Parameters<typeof czceDatasets>[0] = {}): DatasetProvider {
  const found = czceDatasets(options).find((one) => one.id === id);
  if (found === undefined) throw new Error(`没有 ${id}`);
  return found;
}

/** 调用上下文。 */
const ctxOf = (params: Record<string, unknown>, port: EgressPort) => ({
  params,
  port,
  signal: new AbortController().signal,
});

describe('URL', () => {
  it('按年 / 日分目录，三个面各一个文件名', () => {
    expect(dailyUrl('2026-11-27')).toBe('https://www.czce.com.cn/cn/DFSStaticFiles/Future/2026/20261127/FutureDataDaily.txt');
    expect(optionUrl('2026-11-27')).toBe('https://www.czce.com.cn/cn/DFSStaticFiles/Option/2026/20261127/OptionDataDaily.txt');
    expect(rankUrl('2026-11-27')).toBe('https://www.czce.com.cn/cn/DFSStaticFiles/Future/2026/20261127/FutureDataHolding.txt');
  });
});

describe('日期', () => {
  it('上海时区的今天与回看窗口', () => {
    expect(shanghaiToday(Date.parse('2026-11-27T16:30:00Z'))).toBe('2026-11-28');
    expect(shiftDay('2026-11-01', -1)).toBe('2026-10-31');
    expect(candidatesOf(undefined, Date.parse('2026-11-28T04:00:00Z'))).toHaveLength(15);
  });
});

describe('期货日行情', () => {
  const read = datasetOf('czce:futures-daily').read;

  it('一行一个合约，product 过滤大小写不敏感', async () => {
    const port = portOf([{ match: 'FutureDataDaily.txt', text: DAILY }], []);
    const all = await read(ctxOf({ date: '2026-11-27' }, port)) as { rows: Array<{ symbol: string }> };
    expect(all.rows.map((one) => one.symbol)).toEqual(['AP612', 'CF701']);
    const one = await read(ctxOf({ date: '2026-11-27', product: 'ap' }, port)) as { rows: Array<{ symbol: string }> };
    expect(one.rows.map((one) => one.symbol)).toEqual(['AP612']);
  });

  it('今天没有就往回找，载荷带实际日期', async () => {
    const calls: Call[] = [];
    const port = portOf([{ match: '20261127/FutureDataDaily.txt', text: DAILY }], calls);
    const payload = await datasetOf('czce:futures-daily', { now: () => Date.parse('2026-11-28T04:00:00Z') })
      .read(ctxOf({}, port)) as { date: string };
    expect(payload.date).toBe('2026-11-27');
    expect(calls).toHaveLength(2);
  });

  it('标题里的日期与请求不符就报错', async () => {
    const port = portOf([{ match: 'FutureDataDaily.txt', text: DAILY.replace('2026-11-27', '2026-11-26') }], []);
    await expect(read(ctxOf({ date: '2026-11-27' }, port))).rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('404 且给了 date = not-covered，只打一次', async () => {
    const calls: Call[] = [];
    await expect(read(ctxOf({ date: '2026-11-28' }, portOf([], calls)))).rejects.toMatchObject({ code: 'not-covered' });
    expect(calls).toHaveLength(1);
  });

  it('412 是上游拦截，不是「没有数据」', async () => {
    await expect(read(ctxOf({ date: '2026-11-27' }, portOf([{ match: '.txt', status: 412 }], []))))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('429 归 rate-limited', async () => {
    await expect(read(ctxOf({ date: '2026-11-27' }, portOf([{ match: '.txt', status: 429 }], []))))
      .rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('2015-09-21 之前的日期直接说清楚', async () => {
    await expect(read(ctxOf({ date: '2015-01-05' }, portOf([], []))))
      .rejects.toMatchObject({ code: 'not-covered', message: expect.stringContaining('2015-09-21') });
  });

  it('坏参数是 bad-args', async () => {
    for (const params of [{ date: '2026-02-30' }, { product: 'AP1' }, { limit: 0 }, { level: 'product' }]) {
      await expect(read(ctxOf(params, portOf([], [])))).rejects.toMatchObject({ code: 'bad-args' });
    }
  });
});

describe('期权日行情', () => {
  const read = datasetOf('czce:option-daily').read;

  it('product 必填', async () => {
    await expect(read(ctxOf({ date: '2026-11-27' }, portOf([], [])))).rejects.toMatchObject({ code: 'bad-args' });
  });

  it('带出 DELTA 与隐含波动率', async () => {
    const port = portOf([{ match: 'OptionDataDaily.txt', text: OPTIONS }], []);
    const payload = await read(ctxOf({ date: '2026-11-27', product: 'AP' }, port)) as { rows: Array<{ symbol: string; delta?: number; impliedVolatility?: number }> };
    expect(payload.rows.map((one) => one.symbol)).toEqual(['AP703C4500']);
    expect(payload.rows[0]).toMatchObject({ delta: 0.9378, impliedVolatility: 39.33 });
  });
});

describe('持仓排名', () => {
  const rank = datasetOf('czce:position-rank');

  it('缺省只要合约级，且必须给 product', async () => {
    await expect(rank.read(ctxOf({ date: '2026-11-27' }, portOf([], [])))).rejects.toMatchObject({ code: 'bad-args' });
    const port = portOf([{ match: 'FutureDataHolding.txt', text: RANK }], []);
    const payload = await rank.read(ctxOf({ date: '2026-11-27', product: 'AP' }, port)) as { rows: Array<{ symbol: string; level: string }> };
    expect(payload.rows.every((one) => one.level === 'contract' && one.symbol === 'AP612')).toBe(true);
    expect(payload.rows).toHaveLength(3);
  });

  it('level=product 只要品种段', async () => {
    const port = portOf([{ match: 'FutureDataHolding.txt', text: RANK }], []);
    const payload = await rank.read(ctxOf({ date: '2026-11-27', product: 'AP', level: 'product' }, port)) as { rows: Array<{ symbol: string }> };
    expect(payload.rows.map((one) => one.symbol)).toEqual(['AP', 'AP', 'AP']);
  });

  it('坏 level 是 bad-args', async () => {
    await expect(rank.read(ctxOf({ level: 'series', product: 'AP' }, portOf([], [])))).rejects.toMatchObject({ code: 'bad-args' });
  });
});
