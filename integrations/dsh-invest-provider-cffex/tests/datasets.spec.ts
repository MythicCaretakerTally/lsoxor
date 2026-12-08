// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { DatasetProvider, EgressPort } from 'dsh-invest';
import { cffexDatasets, dailyUrl, rankUrl, shanghaiToday, shiftDay } from '../src/host/datasets.ts';
import { gbkBytes } from './gbk.ts';

/** 每个请求记一笔，断言「几天都 404 时打了几次」。 */
interface Call {
  readonly url: string;
}

/** 夹具按 GBK 编码 —— 上游就是 GBK，用 UTF-8 造字节会在解码后变成乱码表头。 */
const bytesOf = gbkBytes;

const header = '合约代码,今开盘,最高价,最低价,成交量,成交金额,持仓量,持仓变化,今收盘,今结算,前结算,涨跌1,涨跌2,Delta';
const IF2612 = 'IF2612,3862,4084.8,3848.6,159665,19062336.108,191400,26347,4075,4058.6,3844,231,214.6,--';
const T2612 = 'T2612,110.11,110.135,110.03,26670,2936385.37,13021,-19878,110.085,110.065,110.11,-0.025,-0.045,--';
const HO_CALL = 'HO2612-C-2450,279,375.6,279,61,210.932,75,26,364,377.4,269.4,94.6,108,0.9880';

/** 一天的日行情 CSV：两个期货 + 一个期权（上游把期货与期权放在同一个文件里）。 */
const DAILY = [header, IF2612, T2612, HO_CALL].join('\n');

/** 一天的排名 CSV（一个合约、三个口径）。 */
const RANK = [
  '交易日,合约,排名,成交量排名,,,持买单量排名,,,持卖单量排名,,',
  ',,,会员简称,成交量,比上一交易日增减,会员简称,持买单量,比上一交易日增减,会员简称,持卖单量,比上一交易日增减',
  '20261127,IF2612,1,A,62543,32578,B,30833,6076,C,37081,7186',
].join('\n');

/**
 * 假出站面：按 URL 命中给出应答，未命中的一律 404。
 * @param routes - 路径包含某片段时的应答。
 * @param calls - 记录器。
 */
function portOf(
  routes: ReadonlyArray<{ readonly match: string; readonly status?: number; readonly body?: string; readonly bytes?: Uint8Array }>,
  calls: Call[],
): EgressPort {
  return {
    async fetchJson(url: string) {
      calls.push({ url });
      const hit = routes.find((one) => url.includes(one.match));
      if (hit === undefined) return { status: 404, body: '' };
      return {
        status: hit.status ?? 200,
        body: hit.body === undefined ? undefined : hit.body,
        ...(hit.bytes === undefined ? {} : { bytes: hit.bytes }),
      };
    },
  } as unknown as EgressPort;
}

/** 取某个 dataset。 */
function datasetOf(id: string, options: Parameters<typeof cffexDatasets>[0] = {}): DatasetProvider {
  const found = cffexDatasets(options).find((one) => one.id === id);
  if (found === undefined) throw new Error(`没有 ${id}`);
  return found;
}

describe('URL', () => {
  it('日行情按年月 / 日分目录', () => {
    expect(dailyUrl('2026-11-27')).toBe('http://www.cffex.com.cn/fzjy/mrhq/202611/27/20261127_1.csv');
  });

  it('排名按品种一个文件', () => {
    expect(rankUrl('2026-11-27', 'IF')).toBe('http://www.cffex.com.cn/sj/ccpm/202611/27/IF_1.csv');
  });
});

describe('日期', () => {
  it('上海时区的今天不跟着进程时区跑', () => {
    // 2026-11-27T16:30:00Z = 北京时间 2026-11-28 00:30
    expect(shanghaiToday(Date.parse('2026-11-27T16:30:00Z'))).toBe('2026-11-28');
    expect(shanghaiToday(Date.parse('2026-11-27T15:30:00Z'))).toBe('2026-11-27');
  });

  it('shiftDay 跨月', () => {
    expect(shiftDay('2026-11-01', -1)).toBe('2026-10-31');
  });
});

describe('参数', () => {
  const read = datasetOf('cffex:futures-daily', { now: () => Date.parse('2026-11-28T04:00:00Z') }).read;

  it('缺省：不限品种、limit 1000', async () => {
    const calls: Call[] = [];
    const port = portOf([{ match: '20261127_1.csv', bytes: bytesOf(DAILY) }], calls);
    const payload = await read({ params: {}, port, signal: new AbortController().signal }) as { rows: unknown[]; total: number };
    expect(payload.rows).toHaveLength(2);
    expect(payload.total).toBe(2);
  });

  it('坏日期 / 坏品种 / 坏 limit 都是 bad-args', async () => {
    const port = portOf([], []);
    for (const params of [{ date: '2026-02-30' }, { date: '20261127' }, { product: 'XX' }, { limit: 0 }, { limit: 1.5 }]) {
      await expect(read({ params, port, signal: new AbortController().signal })).rejects.toMatchObject({ code: 'bad-args' });
    }
  });

  it('product 过滤只留该品种', async () => {
    const calls: Call[] = [];
    const port = portOf([{ match: '_1.csv', bytes: bytesOf(DAILY) }], calls);
    const payload = await read({ params: { product: 'if' }, port, signal: new AbortController().signal }) as { rows: Array<{ symbol: string }> };
    expect(payload.rows.map((one) => one.symbol)).toEqual(['IF2612']);
  });

  it('limit 截断但留下 total', async () => {
    const port = portOf([{ match: '_1.csv', bytes: bytesOf(DAILY) }], []);
    const payload = await read({ params: { limit: 1 }, port, signal: new AbortController().signal }) as { rows: unknown[]; total: number };
    expect(payload.rows).toHaveLength(1);
    expect(payload.total).toBe(2);
  });
});

describe('回看最近一个有数据的交易日', () => {
  it('今天没有就往回找，载荷带的是实际日期', async () => {
    const calls: Call[] = [];
    const port = portOf([{ match: '20261127_1.csv', bytes: bytesOf(DAILY) }], calls);
    const payload = await datasetOf('cffex:futures-daily', { now: () => Date.parse('2026-11-28T04:00:00Z') })
      .read({ params: {}, port, signal: new AbortController().signal }) as { date: string };
    expect(payload.date).toBe('2026-11-27');
    // 周六 11-28 一次 404，再退一天命中
    expect(calls).toHaveLength(2);
    expect(calls[0]?.url).toContain('20261128_1.csv');
  });

  it('给了 date 就只请求那一天，没有就是 not-covered', async () => {
    const calls: Call[] = [];
    const port = portOf([], calls);
    await expect(datasetOf('cffex:option-daily').read(
      { params: { date: '2026-11-28' }, port, signal: new AbortController().signal },
    )).rejects.toMatchObject({ code: 'not-covered' });
    expect(calls).toHaveLength(1);
  });
});

describe('失败分类', () => {
  it('429 是 rate-limited', async () => {
    const port = portOf([{ match: '_1.csv', status: 429 }], []);
    await expect(datasetOf('cffex:futures-daily').read(
      { params: { date: '2026-11-27' }, port, signal: new AbortController().signal },
    )).rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('5xx 是 upstream-error', async () => {
    const port = portOf([{ match: '_1.csv', status: 503 }], []);
    await expect(datasetOf('cffex:futures-daily').read(
      { params: { date: '2026-11-27' }, port, signal: new AbortController().signal },
    )).rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('表头变了是 upstream-error，不折成「没有数据」', async () => {
    const port = portOf([{ match: '_1.csv', bytes: bytesOf('合约代码,开盘价\nIF2612,1') }], []);
    await expect(datasetOf('cffex:futures-daily').read(
      { params: { date: '2026-11-27' }, port, signal: new AbortController().signal },
    )).rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('一页 HTML 折成「这天没有」，继续往前看', async () => {
    const calls: Call[] = [];
    const port = portOf([
      { match: '20261128_1.csv', bytes: bytesOf('<!DOCTYPE html><html></html>') },
      { match: '20261127_1.csv', bytes: bytesOf(DAILY) },
    ], calls);
    const payload = await datasetOf('cffex:futures-daily', { now: () => Date.parse('2026-11-28T04:00:00Z') })
      .read({ params: {}, port, signal: new AbortController().signal }) as { date: string };
    expect(payload.date).toBe('2026-11-27');
    expect(calls).toHaveLength(2);
  });
});

describe('持仓排名', () => {
  const rank = datasetOf('cffex:position-rank');

  it('探路品种没有数据就整天跳过，不把 11 个品种都打一遍', async () => {
    const calls: Call[] = [];
    const port = portOf([{ match: 'IF_1.csv', status: 404 }], calls);
    await expect(rank.read({ params: { date: '2026-11-28' }, port, signal: new AbortController().signal }))
      .rejects.toMatchObject({ code: 'not-covered' });
    expect(calls).toHaveLength(1);
  });

  it('只读指定品种时只打一个请求', async () => {
    const calls: Call[] = [];
    const port = portOf([{ match: 'IH_1.csv', bytes: bytesOf(RANK) }], calls);
    const payload = await rank.read({ params: { date: '2026-11-27', product: 'IH' }, port, signal: new AbortController().signal }) as { products: string[]; rows: unknown[] };
    expect(calls).toHaveLength(1);
    expect(payload.products).toEqual(['IH']);
    expect(payload.rows).toHaveLength(3);
  });

  it('文件里的交易日与请求不符就报错', async () => {
    const port = portOf([{ match: 'IF_1.csv', bytes: bytesOf(RANK.replace('20261127', '20261126')) }], []);
    await expect(rank.read({ params: { date: '2026-11-27', product: 'IF' }, port, signal: new AbortController().signal }))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});
