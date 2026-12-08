// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { DatasetProvider, EgressPort } from 'dsh-invest';
import { candidatesOf, dailyUrl, optionUrl, rankUrl, shanghaiToday, shiftDay, ineDatasets } from '../src/host/datasets.ts';

interface Call {
  readonly url: string;
}

/** 一天的期货日行情（两条：cu 与 ag）。 */
const DAILY = {
  report_date: '20261127',
  o_curinstrument: [
    { PRODUCTGROUPID: 'cu', PRODUCTCLASS: '1', PRODUCTID: 'cu_f', DELIVERYMONTH: '2612', OPENPRICE: 92050, HIGHESTPRICE: 96770, LOWESTPRICE: 91600, CLOSEPRICE: 95980, SETTLEMENTPRICE: 94300, PRESETTLEMENTPRICE: 91610, VOLUME: 50557, OPENINTEREST: 80872, OPENINTERESTCHG: -14197, TURNOVER: 2383791.86 },
    { PRODUCTGROUPID: 'ag', PRODUCTCLASS: '1', PRODUCTID: 'ag_f', DELIVERYMONTH: '2612', CLOSEPRICE: 12000, VOLUME: 10, TURNOVER: 100 },
    { PRODUCTGROUPID: 'sc', PRODUCTCLASS: '1', PRODUCTID: 'sc_f', DELIVERYMONTH: '2701', CLOSEPRICE: 602.4, VOLUME: 111734 },
    { PRODUCTGROUPID: '', PRODUCTID: '总计', CLOSEPRICE: '', VOLUME: 11554920 },
  ],
};

/** 一天的期权行情。 */
const OPTIONS = {
  report_date: '20261127',
  o_curinstrument: [
    { INSTRUMENTID: 'cu2701C76000', PRODUCTGROUPID: 'cu', PRODUCTID: 'cu_o', CLOSEPRICE: 300, DELTA: 0.5, VOLUME: 2, STRIKEPRICE: 76000, OPTIONSTYPE: '1', UNDERLYINGINSTRID: 'cu2701' },
    { INSTRUMENTID: 'sc2701C415', PRODUCTGROUPID: 'sc', PRODUCTID: 'sc_o', CLOSEPRICE: 182.95, DELTA: 0.996289, VOLUME: 0, STRIKEPRICE: 415, OPTIONSTYPE: '1', UNDERLYINGINSTRID: 'sc2701' },
  ],
};

/** 一天的排名（合约级一条）。 */
const RANK = {
  report_date: '20261127',
  o_cursor: [{
    INSTRUMENTID: 'sc2701', RANK: 1,
    PARTICIPANTABBR1: 'A', CJ1: 15618, CJ1_CHG: -4910,
    PARTICIPANTABBR2: 'B', CJ2: 9921, CJ2_CHG: -1966,
    PARTICIPANTABBR3: 'C', CJ3: 8355, CJ3_CHG: -1565,
  }],
};

/** 假出站面：按 URL 片段命中；未命中一律 404。 */
function portOf(
  routes: ReadonlyArray<{ readonly match: string; readonly status?: number; readonly body?: unknown }>,
  calls: Call[],
): EgressPort {
  return {
    async fetchJson(url: string) {
      calls.push({ url });
      const hit = routes.find((one) => url.includes(one.match));
      if (hit === undefined) return { status: 404, body: undefined };
      return { status: hit.status ?? 200, body: hit.body };
    },
  } as unknown as EgressPort;
}

/** 取一个 dataset。 */
function datasetOf(id: string, options: Parameters<typeof ineDatasets>[0] = {}): DatasetProvider {
  const found = ineDatasets(options).find((one) => one.id === id);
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
  it('三个面各自的目录', () => {
    expect(dailyUrl('2026-11-27')).toBe('https://www.ine.cn/data/tradedata/future/dailydata/kx20261127.dat');
    expect(optionUrl('2026-11-27')).toBe('https://www.ine.cn/data/tradedata/option/dailydata/kx20261127.dat');
    expect(rankUrl('2026-11-27')).toBe('https://www.ine.cn/data/tradedata/future/dailydata/pm20261127.dat');
  });
});

describe('日期', () => {
  it('上海时区的今天', () => {
    expect(shanghaiToday(Date.parse('2026-11-27T16:30:00Z'))).toBe('2026-11-28');
    expect(shiftDay('2026-11-01', -1)).toBe('2026-10-31');
  });

  it('缺省从今天往回找 15 个候选日', () => {
    expect(candidatesOf(undefined, Date.parse('2026-11-28T04:00:00Z'))).toHaveLength(15);
    expect(candidatesOf('2026-11-27', 0)).toEqual(['2026-11-27']);
  });
});

describe('期货日行情', () => {
  const read = datasetOf('ine:futures-daily').read;

  it('只留上期能源，剔除上期所品种与总计行', async () => {
    const port = portOf([{ match: 'kx20261127.dat', body: DAILY }], []);
    const payload = await read(ctxOf({ date: '2026-11-27' }, port)) as { rows: Array<{ symbol: string }>; total: number };
    expect(payload.rows.map((one) => one.symbol)).toEqual(['sc2701']);
    expect(payload.total).toBe(1);
  });

  it('今天没有就往回找，载荷带实际日期', async () => {
    const calls: Call[] = [];
    const port = portOf([{ match: 'kx20261127.dat', body: DAILY }], calls);
    const payload = await datasetOf('ine:futures-daily', { now: () => Date.parse('2026-11-28T04:00:00Z') })
      .read(ctxOf({}, port)) as { date: string };
    expect(payload.date).toBe('2026-11-27');
    expect(calls).toHaveLength(2);
  });

  it('product 过滤', async () => {
    const port = portOf([{ match: 'kx20261127.dat', body: DAILY }], []);
    const payload = await read(ctxOf({ date: '2026-11-27', product: 'SC' }, port)) as { rows: Array<{ product: string }> };
    expect(payload.rows.map((one) => one.product)).toEqual(['sc']);
  });

  it('价格全空 = 还没发布，继续往前看', async () => {
    const empty = { report_date: '20261128', o_curinstrument: [{ PRODUCTGROUPID: 'cu', PRODUCTCLASS: '1', PRODUCTID: 'cu_f', DELIVERYMONTH: '2612', CLOSEPRICE: '' }] };
    const calls: Call[] = [];
    const port = portOf([
      { match: 'kx20261128.dat', body: empty },
      { match: 'kx20261127.dat', body: DAILY },
    ], calls);
    const payload = await datasetOf('ine:futures-daily', { now: () => Date.parse('2026-11-28T04:00:00Z') })
      .read(ctxOf({}, port)) as { date: string };
    expect(payload.date).toBe('2026-11-27');
    expect(calls).toHaveLength(2);
  });

  it('文件里的交易日与请求不符就报错', async () => {
    const port = portOf([{ match: 'kx20261127.dat', body: { ...DAILY, report_date: '20261126' } }], []);
    await expect(read(ctxOf({ date: '2026-11-27' }, port))).rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('404 且给了 date = not-covered，只打一次', async () => {
    const calls: Call[] = [];
    const port = portOf([], calls);
    await expect(read(ctxOf({ date: '2026-11-28' }, port))).rejects.toMatchObject({ code: 'not-covered' });
    expect(calls).toHaveLength(1);
  });

  it('429 / 5xx 各归其类', async () => {
    await expect(read(ctxOf({ date: '2026-11-27' }, portOf([{ match: '.dat', status: 429 }], []))))
      .rejects.toMatchObject({ code: 'rate-limited' });
    await expect(read(ctxOf({ date: '2026-11-27' }, portOf([{ match: '.dat', status: 503 }], []))))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('坏参数是 bad-args', async () => {
    const port = portOf([], []);
    for (const params of [{ date: '2026-02-30' }, { product: 'CU1' }, { limit: 0 }, { level: 'contract' }]) {
      await expect(read(ctxOf(params, port))).rejects.toMatchObject({ code: 'bad-args' });
    }
  });
});

describe('期权日行情', () => {
  const read = datasetOf('ine:option-daily').read;

  it('product 可省略（一天只有几百个合约）', async () => {
    const port = portOf([{ match: 'kx20261127.dat', body: OPTIONS }], []);
    const payload = await read(ctxOf({ date: '2026-11-27' }, port)) as { rows: Array<{ symbol: string }> };
    expect(payload.rows.map((one) => one.symbol)).toEqual(['sc2701C415']);
  });

  it('只回该品种的合约', async () => {
    const port = portOf([{ match: 'kx20261127.dat', body: OPTIONS }], []);
    const payload = await read(ctxOf({ date: '2026-11-27', product: 'sc' }, port)) as { rows: Array<{ symbol: string; delta?: number }> };
    expect(payload.rows.map((one) => one.symbol)).toEqual(['sc2701C415']);
    expect(payload.rows[0]?.delta).toBe(0.996289);
  });
});

describe('持仓排名', () => {
  const rank = datasetOf('ine:position-rank');

  it('缺省只要合约级', async () => {
    const withProduct = {
      report_date: '20261127',
      o_cursor: [
        ...RANK.o_cursor,
        { INSTRUMENTID: 'scall', RANK: 1, PARTICIPANTABBR1: 'A', CJ1: 1, PARTICIPANTABBR2: 'B', CJ2: 2, PARTICIPANTABBR3: 'C', CJ3: 3 },
      ],
    };
    const port = portOf([{ match: 'pm20261127.dat', body: withProduct }], []);
    const payload = await rank.read(ctxOf({ date: '2026-11-27' }, port)) as { rows: Array<{ level: string }> };
    expect(payload.rows.every((one) => one.level === 'contract')).toBe(true);
    expect(payload.rows).toHaveLength(3);
  });

  it('level=product 只要品种合计', async () => {
    const withProduct = {
      report_date: '20261127',
      o_cursor: [
        ...RANK.o_cursor,
        { INSTRUMENTID: 'scall', RANK: 1, PARTICIPANTABBR1: 'A', CJ1: 1, PARTICIPANTABBR2: 'B', CJ2: 2, PARTICIPANTABBR3: 'C', CJ3: 3 },
      ],
    };
    const port = portOf([{ match: 'pm20261127.dat', body: withProduct }], []);
    const payload = await rank.read(ctxOf({ date: '2026-11-27', level: 'product' }, port)) as { rows: Array<{ symbol: string }> };
    expect(payload.rows.map((one) => one.symbol)).toEqual(['sc', 'sc', 'sc']);
  });

  it('坏 level 是 bad-args', async () => {
    await expect(rank.read(ctxOf({ level: 'series' }, portOf([], [])))).rejects.toMatchObject({ code: 'bad-args' });
  });
});

describe('SHFE 视图', () => {
  it('同一个上游文件，另一半只留上期所的品种', async () => {
    const port = portOf([{ match: 'kx20261127.dat', body: DAILY }], []);
    const shfe = datasetOf('ine:futures-daily', { side: 'shfe' });
    const payload = await shfe.read(ctxOf({ date: '2026-11-27' }, port)) as { rows: Array<{ symbol: string }> };
    expect(payload.rows.map((one) => one.symbol)).toEqual(['cu2612', 'ag2612']);
  });
});
