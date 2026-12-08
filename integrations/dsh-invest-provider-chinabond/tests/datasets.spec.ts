// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { DatasetProvider, EgressPort } from 'dsh-invest';
import { chinabondDatasets, historyUrl, yieldCurveParams } from '../src/host/datasets.ts';
import type { YieldCurvePayload } from '../src/shared/datasets.ts';
import { DAY_1201, DAY_1202, page } from './fixture.ts';

/** 记一笔请求，断言「只打了一次」或「参数进了 URL」。 */
interface Call {
  readonly url: string;
}

const signal = new AbortController().signal;

/** 假出站面：按 URL 片段命中给出应答，未命中的一律 404。 */
function portOf(
  routes: ReadonlyArray<{ readonly match: string; readonly status?: number; readonly body?: unknown; readonly fail?: unknown }>,
  calls: Call[] = [],
): EgressPort {
  return {
    async fetchJson(url: string) {
      calls.push({ url });
      const hit = routes.find((one) => url.includes(one.match));
      if (hit === undefined) return { status: 404, body: '' };
      if (hit.fail !== undefined) throw hit.fail;
      return { status: hit.status ?? 200, body: hit.body === undefined ? '' : hit.body };
    },
  } as unknown as EgressPort;
}

/** 取这个 dataset（可注入时钟 / 出站）。 */
function datasetOf(options: Parameters<typeof chinabondDatasets>[0] = {}): DatasetProvider {
  const found = chinabondDatasets(options).find((one) => one.id === 'chinabond:yield-curve');
  if (found === undefined) throw new Error('没有 chinabond:yield-curve');
  return found;
}

/** 用给定参数读一次。 */
async function read(
  params: Readonly<Record<string, unknown>>,
  port: EgressPort,
  options: Parameters<typeof chinabondDatasets>[0] = {},
): Promise<YieldCurvePayload> {
  return await datasetOf(options).read({ params, port, signal }) as YieldCurvePayload;
}

describe('URL', () => {
  it('四条曲线各用页面的 qxId', () => {
    expect(historyUrl('2026-11-28', '2026-12-02', 'all')).toBe(
      'https://yield.chinabond.com.cn/cbweb-pbc-web/pbc/historyQuery?startDate=2026-11-28&endDate=2026-12-02&gjqx=0&qxId=ycqx&locale=cn_ZH',
    );
    expect(historyUrl('2026-11-28', '2026-12-02', 'treasury')).toContain('qxId=hzsylqx');
    expect(historyUrl('2026-11-28', '2026-12-02', 'bank_aaa')).toContain('qxId=syyhsylqx');
    expect(historyUrl('2026-11-28', '2026-12-02', 'mtn_aaa')).toContain('qxId=zdqpjsylqx');
  });
});

describe('参数', () => {
  it('缺省：三条都要、窗口最近 30 天、limit 1000', () => {
    const params = yieldCurveParams({}, Date.parse('2026-12-04T02:00:00Z'));
    expect(params).toEqual({ curve: 'all', from: '2026-11-05', to: '2026-12-04', limit: 1000 });
  });

  it('只给 to 时 from 往前 29 天；只给 from 时 to 是今天', () => {
    expect(yieldCurveParams({ to: '2026-12-04' }, 0)).toEqual({
      curve: 'all', from: '2026-11-05', to: '2026-12-04', limit: 1000,
    });
    expect(yieldCurveParams({ from: '2026-11-01' }, Date.parse('2026-12-04T02:00:00Z'))).toEqual({
      curve: 'all', from: '2026-11-01', to: '2026-12-04', limit: 1000,
    });
  });

  it('坏曲线 / 坏日期 / 反区间 / 超一年 / 坏 limit 都是 bad-args', () => {
    const badArgs = (params: Readonly<Record<string, unknown>>): void => {
      try {
        yieldCurveParams(params, 0);
      } catch (error) {
        expect(error).toMatchObject({ code: 'bad-args' });
        return;
      }
      throw new Error(`预期 ${JSON.stringify(params)} 抛 bad-args`);
    };
    for (const params of [
      { curve: 'ycqx' },
      { from: '2026-02-30' },
      { from: '20261201' },
      { from: '2026-12-02', to: '2026-12-01' },
      { from: '2025-01-01', to: '2026-01-02' },
      { limit: 0 },
      { limit: 1.5 },
      { limit: 4001 },
    ]) {
      badArgs(params);
    }
  });
});

describe('读取', () => {
  it('解析整页，保持日期降序', async () => {
    const calls: Call[] = [];
    const port = portOf([{ match: 'historyQuery', body: page([...DAY_1202, ...DAY_1201]) }], calls);
    const payload = await read({ from: '2026-12-01', to: '2026-12-02' }, port);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain('startDate=2026-12-01');
    expect(payload.curve).toBe('all');
    expect(payload.rows).toHaveLength(4);
    expect(payload.rows[0]).toMatchObject({ date: '2026-12-02', curve: 'treasury', y1: 1.1666 });
    expect(payload.rows[2]).toMatchObject({ date: '2026-12-02', curve: 'mtn_aaa', y30: null });
    expect(payload.rows[3]).toMatchObject({ date: '2026-12-01', curve: 'treasury' });
  });

  it('空表就是空 rows，不是错误（某天整天缺失无法判定）', async () => {
    const port = portOf([{ match: 'historyQuery', body: page([]) }]);
    await expect(read({ from: '2026-12-03', to: '2026-12-03' }, port)).resolves.toEqual({ curve: 'all', rows: [] });
  });

  it('单条曲线用单条 qxId，只回该曲线', async () => {
    const calls: Call[] = [];
    const port = portOf([
      { match: 'qxId=hzsylqx', body: page([DAY_1202[0] as string[], ...DAY_1201]) },
    ], calls);
    const payload = await read({ curve: 'treasury', from: '2026-12-01', to: '2026-12-02' }, port);
    expect(calls[0]?.url).toContain('qxId=hzsylqx');
    expect(payload.curve).toBe('treasury');
    expect(payload.rows.every((one) => one.curve === 'treasury')).toBe(true);
  });

  it('limit 截断行数', async () => {
    const port = portOf([{ match: 'historyQuery', body: page([...DAY_1202, ...DAY_1201]) }]);
    const payload = await read({ from: '2026-12-01', to: '2026-12-02', limit: 2 }, port);
    expect(payload.rows).toHaveLength(2);
  });

  it('行日期落在请求区间之外是 upstream-error', async () => {
    const port = portOf([{ match: 'historyQuery', body: page(DAY_1202) }]);
    await expect(read({ from: '2026-11-01', to: '2026-12-01' }, port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('同一 (date, curve) 重复是 upstream-error', async () => {
    const port = portOf([{ match: 'historyQuery', body: page([...DAY_1202, DAY_1202[0] as string[]]) }]);
    await expect(read({ from: '2026-12-02', to: '2026-12-02' }, port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('请求一条曲线却拿到另一条是 upstream-error', async () => {
    const port = portOf([{ match: 'historyQuery', body: page(DAY_1202) }]);
    await expect(read({ curve: 'treasury', from: '2026-12-02', to: '2026-12-02' }, port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('表头变了是 upstream-error，不折成空数据', async () => {
    const changed = page(DAY_1202).replace('30<!-- 年 -->年', '20<!-- 年 -->年');
    const port = portOf([{ match: 'historyQuery', body: changed }]);
    await expect(read({ from: '2026-12-02', to: '2026-12-02' }, port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('非字符串响应体折成 upstream-error', async () => {
    const port = portOf([{ match: 'historyQuery', body: { html: page([]) } }]);
    await expect(read({ from: '2026-12-02', to: '2026-12-02' }, port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});

describe('失败分类', () => {
  it('429 是 rate-limited', async () => {
    const port = portOf([{ match: 'historyQuery', status: 429 }]);
    await expect(read({ from: '2026-12-02', to: '2026-12-02' }, port))
      .rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('5xx 是 upstream-error', async () => {
    const port = portOf([{ match: 'historyQuery', status: 503 }]);
    await expect(read({ from: '2026-12-02', to: '2026-12-02' }, port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('传输层异常是 upstream-error', async () => {
    const port = portOf([{ match: 'historyQuery', fail: new Error('ECONNRESET') }]);
    await expect(read({ from: '2026-12-02', to: '2026-12-02' }, port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('宿主给的限流码保留为 rate-limited', async () => {
    const port = portOf([{ match: 'historyQuery', fail: Object.assign(new Error('退避中'), { code: 'rate-limited' }) }]);
    await expect(read({ from: '2026-12-02', to: '2026-12-02' }, port))
      .rejects.toMatchObject({ code: 'rate-limited' });
  });
});
