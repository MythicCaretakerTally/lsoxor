// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  DAILY_PACKAGE_DATASET,
  LIMIT_DEFAULT,
  LIMIT_MAX,
  MAX_BYTES,
} from '../src/shared/datasets.ts';
import {
  dailyParamsOf,
  dailyPayloadOf,
  packageUrl,
  shanghaiToday,
  tdxDatasets,
} from '../src/host/datasets.ts';
import { packageFiles, packageZip } from './fixtures.ts';

/** 一次出站请求。 */
interface Call {
  readonly url: string;
  readonly init?: {
    readonly binary?: true;
    readonly headers?: Readonly<Record<string, string>>;
  };
}

/** 假出站面：固定应答，把每次请求记下来。 */
function portOf(reply: { status?: number; bytes?: Uint8Array }, calls: Call[] = []): EgressPort {
  return {
    async fetchJson(url: string, init?: Call['init']) {
      calls.push({ url, ...(init === undefined ? {} : { init }) });
      return {
        status: reply.status ?? 200,
        body: null,
        ...(reply.bytes === undefined ? {} : { bytes: reply.bytes }),
      };
    },
  } as unknown as EgressPort;
}

/** 取某个 dataset。 */
function datasetOf(options: Parameters<typeof tdxDatasets>[0] = {}): DatasetProvider {
  const found = tdxDatasets(options).find((one) => one.id === DAILY_PACKAGE_DATASET);
  if (found === undefined) throw new Error(`没有 ${DAILY_PACKAGE_DATASET}`);
  return found;
}

/** 缺省时钟：北京时间 2026-12-04 12:00。 */
const NOW = (): number => Date.parse('2026-12-04T04:00:00Z');

/** 读一次。 */
async function read(
  params: Record<string, unknown>,
  reply: { status?: number; bytes?: Uint8Array },
  options: Parameters<typeof tdxDatasets>[0] = { now: NOW },
  calls: Call[] = [],
): Promise<Record<string, unknown>> {
  return await datasetOf(options).read({
    params, port: portOf(reply, calls), signal: new AbortController().signal,
  }) as Record<string, unknown>;
}

/** 跑一次并取错误码；没抛错返回 undefined。 */
async function codeOf(run: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await run();
    return undefined;
  } catch (error) {
    return (error as { code?: string }).code;
  }
}

describe('请求', () => {
  it('GET 当日 zip，带 binary 标记', async () => {
    const calls: Call[] = [];
    const payload = await read(
      { date: '2026-12-04', market: 'bj' },
      { bytes: packageZip('2026-12-04', [{ market: 'bj', count: 60 }]) },
      { now: NOW },
      calls,
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://www.tdx.com.cn/products/data/data/g4day/20261204.zip');
    expect(calls[0]?.init?.binary).toBe(true);
    expect(payload['date']).toBe('2026-12-04');
  });

  it('不填 date 就请求北京时间今天', async () => {
    const calls: Call[] = [];
    const payload = await read(
      { market: 'bj' },
      { bytes: packageZip('2026-12-04', [{ market: 'bj', count: 60 }]) },
      { now: NOW },
      calls,
    );
    expect(calls[0]?.url).toBe(packageUrl('2026-12-04'));
    expect(payload['date']).toBe('2026-12-04');
  });

  it('上海时区的今天不跟着进程时区跑', () => {
    expect(shanghaiToday(Date.parse('2026-12-04T16:30:00Z'))).toBe('2026-12-05');
    expect(shanghaiToday(Date.parse('2026-12-04T15:30:00Z'))).toBe('2026-12-04');
  });
});

describe('参数', () => {
  it('坏日期是 bad-args，且一次上游都不打', async () => {
    for (const date of ['2026-02-30', '20261204', '2026-12-4', '']) {
      expect(() => dailyParamsOf({ date }, NOW())).toThrow(/date 必须是 YYYY-MM-DD/);
    }
    const calls: Call[] = [];
    expect(await codeOf(() => read({ date: '2026-02-30' }, { bytes: new Uint8Array(1) }, { now: NOW }, calls)))
      .toBe('bad-args');
    expect(calls).toHaveLength(0);
  });

  it('market / order 只认枚举', async () => {
    for (const market of ['hk', 'shanghai', 1]) {
      expect(await codeOf(() => read({ market }, { bytes: new Uint8Array(1) }))).toBe('bad-args');
    }
    for (const order of ['price', 'code desc', 1]) {
      expect(await codeOf(() => read({ order }, { bytes: new Uint8Array(1) }))).toBe('bad-args');
    }
  });

  it('limit 缺省 200，非整数是 bad-args，越界夹取', async () => {
    expect(dailyParamsOf({}, NOW()).limit).toBe(LIMIT_DEFAULT);
    expect(await codeOf(() => read({ limit: 2.5 }, { bytes: new Uint8Array(1) }))).toBe('bad-args');
    expect(await codeOf(() => read({ limit: '10' }, { bytes: new Uint8Array(1) }))).toBe('bad-args');
    const low = await read({ market: 'bj', limit: -5 }, {
      bytes: packageZip('2026-12-04', [{ market: 'bj', count: 60 }]),
    });
    expect((low['rows'] as unknown[])).toHaveLength(1);
    expect(low['total']).toBe(60);
  });

  it('缺省 limit 截断，但 total 是截断前的行数', async () => {
    const payload = await read({ market: 'bj' }, {
      bytes: packageZip('2026-12-04', [{ market: 'bj', count: 250 }]),
    });
    expect((payload['rows'] as unknown[])).toHaveLength(LIMIT_DEFAULT);
    expect(payload['total']).toBe(250);
  });

  it('limit 上限按 6000 夹取', async () => {
    const payload = await read({ market: 'sh', limit: 999_999 }, {
      bytes: packageZip('2026-12-04', [{ market: 'sh', count: 10_000 }, { market: 'bj', count: 50 }]),
    });
    expect((payload['rows'] as unknown[])).toHaveLength(LIMIT_MAX);
    expect(payload['total']).toBe(10_000);
  });
});

describe('载荷', () => {
  it('一行一只证券：代码 / 名称 / 市场 / 价量额 / 涨跌幅', async () => {
    const payload = await read({ market: 'bj', limit: 1, order: 'code' }, {
      bytes: packageZip('2026-12-04', [{ market: 'bj', count: 60 }]),
    });
    const rows = payload['rows'] as Array<Record<string, unknown>>;
    expect(rows).toEqual([{
      code: '830001',
      name: 'TEST',
      market: 'bj',
      prevClose: 10,
      open: 10.1,
      high: 10.2,
      low: 9.9,
      close: 10.3,
      volume: 100,
      amount: 1_000_000,
      changePct: 3,
    }]);
  });

  it('默认按成交额降序；order=code 按代码升序', async () => {
    const bytes = packageZip('2026-12-04', [{ market: 'bj', count: 60 }]);
    const byAmount = await read({ market: 'bj', limit: 3 }, { bytes });
    expect((byAmount['rows'] as Array<{ code: string }>).map((one) => one.code))
      .toEqual(['830060', '830059', '830058']);
    const byCode = await read({ market: 'bj', limit: 3, order: 'code' }, { bytes });
    expect((byCode['rows'] as Array<{ code: string }>).map((one) => one.code))
      .toEqual(['830001', '830002', '830003']);
  });

  it('close <= 0 的行跳过', async () => {
    const payload = await read({ market: 'bj' }, {
      bytes: packageZip('2026-12-04', [{ market: 'bj', count: 55, dead: 5 }]),
    });
    expect(payload['total']).toBe(50);
  });

  it('声明 6 MiB 上限', () => {
    expect(datasetOf().maxBytes).toBe(MAX_BYTES);
    expect(MAX_BYTES).toBe(6 * 1024 * 1024);
  });
});

describe('京市与残缺包', () => {
  it('2022-05-06 之前请求京市是 not-covered，且不打上游', async () => {
    const calls: Call[] = [];
    expect(await codeOf(() => read({ date: '2022-05-05', market: 'bj' }, { bytes: new Uint8Array(1) }, { now: NOW }, calls)))
      .toBe('not-covered');
    expect(calls).toHaveLength(0);
  });

  it('2022-05-06 之前的包不需要 bj 文件', () => {
    const payload = dailyPayloadOf(
      packageFiles('2022-05-05', [{ market: 'sh', count: 10_000 }]),
      '2022-05-05', 'sh', 5, 'amount',
    );
    expect(payload.total).toBe(10_000);
    expect(payload.rows).toHaveLength(5);
  });

  it('2022-05-06 之后缺 bj 文件是 upstream-error', async () => {
    // bj 校验在解析各市场之前：沪深文件故意做成残缺的，报错仍应指向缺失的 bj。
    const bytes = packageZip('2026-12-04', [{ market: 'sh', count: 5 }]);
    expect(await codeOf(() => read({ market: 'sh' }, { bytes }))).toBe('upstream-error');
    expect(() => dailyPayloadOf(packageFiles('2026-12-04', [{ market: 'sh', count: 5 }]), '2026-12-04', 'sh', 5, 'amount'))
      .toThrow(/缺京市文件/);
  });

  it('包内缺某个市场文件是 upstream-error', () => {
    const files = packageFiles('2026-12-04', [{ market: 'bj', count: 60 }]);
    expect(() => dailyPayloadOf(files, '2026-12-04', 'sh', 5, 'amount')).toThrow(/没有 sh261204/);
  });
});

describe('失败分类', () => {
  it('404 是 not-covered，不是空表', async () => {
    expect(await codeOf(() => read({ market: 'bj' }, { status: 404 }))).toBe('not-covered');
    expect(await codeOf(() => read({ date: '2026-12-05', market: 'bj' }, { status: 404 }))).toBe('not-covered');
  });

  it('429 是 rate-limited', async () => {
    expect(await codeOf(() => read({ market: 'bj' }, { status: 429 }))).toBe('rate-limited');
  });

  it('5xx 是 upstream-error', async () => {
    expect(await codeOf(() => read({ market: 'bj' }, { status: 503 }))).toBe('upstream-error');
  });

  it('2xx 但没有 zip 字节是 upstream-error', async () => {
    expect(await codeOf(() => read({ market: 'bj' }, {}))).toBe('upstream-error');
  });

  it('返回的不是 zip 是 upstream-error', async () => {
    expect(await codeOf(() => read({ market: 'bj' }, { bytes: new TextEncoder().encode('<html>404</html>') })))
      .toBe('upstream-error');
  });
});
