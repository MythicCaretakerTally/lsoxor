// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { DatasetProvider, EgressPort } from 'dsh-invest';
import { sgeDatasets, spotParamsOf } from '../src/host/datasets.ts';
import { AG_DAILYHQ, AU_DAILYHQ, ZERO_ROW } from './fixture.ts';

/** 一次出站请求。 */
interface Call {
  readonly url: string;
  readonly init?: {
    readonly method?: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: string;
  };
}

/** 假出站面的应答：按表单里的 `instid` 命中，未命中的一律 404。 */
interface Reply {
  readonly status?: number;
  readonly body?: unknown;
}

function portOf(replies: Readonly<Record<string, Reply>>, calls: Call[]): EgressPort {
  return {
    async fetchJson(url: string, init?: Parameters<EgressPort['fetchJson']>[1]) {
      calls.push({ url, init });
      const instid = new URLSearchParams(init?.body ?? '').get('instid') ?? '';
      const reply = replies[instid] ?? { status: 404 };
      return { status: reply.status ?? 200, body: reply.body };
    },
  } as unknown as EgressPort;
}

function datasetOf(id: string): DatasetProvider {
  const found = sgeDatasets().find((one) => one.id === id);
  if (found === undefined) throw new Error(`没有 ${id}`);
  return found;
}

/** 读一次 `sge:spot`。 */
function read(params: Readonly<Record<string, unknown>>, port: EgressPort) {
  return datasetOf('sge:spot').read({ params, port, signal: new AbortController().signal });
}

describe('请求', () => {
  it('POST 表单带 Referer，缺省 instid=Au99.99', async () => {
    const calls: Call[] = [];
    await read({}, portOf({ 'Au99.99': { body: AU_DAILYHQ } }, calls));

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://www.sge.com.cn/graph/Dailyhq');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.headers?.['referer']).toBe('https://www.sge.com.cn/');
    expect(new URLSearchParams(calls[0]?.init?.body ?? '').get('instid')).toBe('Au99.99');
  });

  it('instrument 原样进表单（大小写不改）', async () => {
    const calls: Call[] = [];
    await read({ instrument: 'Ag(T+D)' }, portOf({ 'Ag(T+D)': { body: AG_DAILYHQ } }, calls));
    expect(new URLSearchParams(calls[0]?.init?.body ?? '').get('instid')).toBe('Ag(T+D)');
  });
});

describe('参数', () => {
  it('缺省 instrument Au99.99 / limit 250', () => {
    expect(spotParamsOf({})).toEqual({ instrument: 'Au99.99', unit: '元/克', limit: 250 });
  });

  it('白银是元/千克，金是元/克', () => {
    expect(spotParamsOf({ instrument: 'Ag(T+D)' }).unit).toBe('元/千克');
    expect(spotParamsOf({ instrument: 'Au99.95' }).unit).toBe('元/克');
  });

  it('坏 instrument / 坏 limit 都是 bad-args', () => {
    for (const params of [{ instrument: '' }, { instrument: 42 }, { instrument: '  ' }, { limit: 0 }, { limit: 2001 }, { limit: 1.5 }, { limit: '250' }]) {
      let thrown: unknown;
      try {
        spotParamsOf(params);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toMatchObject({ code: 'bad-args' });
    }
  });
});

describe('载荷', () => {
  it('列序是 [date, open, close, low, high]', async () => {
    const payload = await read({}, portOf({ 'Au99.99': { body: AU_DAILYHQ } }, [])) as {
      instrument: string;
      unit: string;
      rows: Array<Record<string, number | string>>;
    };

    expect(payload.instrument).toBe('Au99.99');
    expect(payload.unit).toBe('元/克');
    expect(payload.rows[0]).toEqual({ date: '2016-12-19', open: 262.45, high: 263.5, low: 262.02, close: 262.76 });
    expect(payload.rows).toHaveLength(AU_DAILYHQ.time.length);
  });

  it('无成交日整行 0 不进载荷', async () => {
    const body = { time: [...AU_DAILYHQ.time, ZERO_ROW] };
    const payload = await read({}, portOf({ 'Au99.99': { body } }, [])) as { rows: Array<{ date: string }> };
    expect(payload.rows.map((row) => row.date)).toEqual(AU_DAILYHQ.time.map((row) => row[0]));
  });

  it('代码不存在（上游全 0）就是空表，不编造行', async () => {
    const body = { time: [ZERO_ROW] };
    const payload = await read({ instrument: 'Au99.999' }, portOf({ 'Au99.999': { body } }, [])) as {
      instrument: string;
      rows: unknown[];
    };
    expect(payload.instrument).toBe('Au99.999');
    expect(payload.rows).toEqual([]);
  });

  it('空 time 是空表', async () => {
    const payload = await read({}, portOf({ 'Au99.99': { body: { time: [] } } }, [])) as { rows: unknown[] };
    expect(payload.rows).toEqual([]);
  });

  it('limit 取最近的交易日，载荷仍升序', async () => {
    const payload = await read({ limit: 2 }, portOf({ 'Au99.99': { body: AU_DAILYHQ } }, [])) as {
      rows: Array<{ date: string }>;
    };
    expect(payload.rows.map((row) => row.date)).toEqual(['2016-12-23', '2026-12-04']);
  });

  it('白银单位是元/千克，close 越界不修正', async () => {
    const payload = await read({ instrument: 'Ag(T+D)' }, portOf({ 'Ag(T+D)': { body: AG_DAILYHQ } }, [])) as {
      unit: string;
      rows: Array<Record<string, number | string>>;
    };
    expect(payload.unit).toBe('元/千克');
    expect(payload.rows[0]).toEqual({ date: '2016-12-16', open: 3984, high: 3985, low: 3984, close: 3981 });
  });
});

describe('失败分类', () => {
  it('429 是 rate-limited', async () => {
    await expect(read({}, portOf({ 'Au99.99': { status: 429 } }, []))).rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('5xx 是 upstream-error', async () => {
    await expect(read({}, portOf({ 'Au99.99': { status: 503 } }, []))).rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('出站抛错折成 upstream-error', async () => {
    const port = {
      async fetchJson() {
        throw new Error('boom');
      },
    } as unknown as EgressPort;
    await expect(read({}, port)).rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('格式变了是 upstream-error，不折成空表', async () => {
    const body = { time: [['2016-12-19', 262.45, 262.76, 262.02]] };
    await expect(read({}, portOf({ 'Au99.99': { body } }, []))).rejects.toMatchObject({ code: 'upstream-error' });
  });
});
