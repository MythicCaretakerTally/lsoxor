// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `/datasets*` 诊断路由：目录、按 id 读、参数校验、本机门与错误映射。
 *
 * 这一层只做 HTTP 形状（解析查询串、映射状态码、写 JSON），业务判断全在
 * reader/hub 里 —— 所以用纯替身就能测全部分支，不建 reader、不碰网络。
 * 本机门单独钉：路由本身也要拒绝非本机调用方，不能只靠调用方那道门。
 */
import { describe, expect, it, vi } from 'vitest';
import { handleDatasetRoute, type DatasetRouteDeps } from '../../../../src/host/invest/datasets/routes.ts';
import type { DatasetReadResult } from '../../../../src/host/invest/datasets/read.ts';
import type { DatasetInfo, DatasetProvider } from '../../../../src/shared/invest/dataset.ts';

/** 请求的最小面（宿主 handler 的入参兼容：`socket.remoteAddress` 是本机门的判据）。 */
function fakeRequest(options: { method?: string; url?: string; address?: string } = {}) {
  return {
    method: options.method ?? 'GET',
    url: options.url ?? '/datasets',
    socket: { remoteAddress: options.address ?? '127.0.0.1' },
  };
}

function fakeResponse() {
  const captured: { statusCode: number; headers: Record<string, string>; body: string } = {
    statusCode: 0,
    headers: {},
    body: '',
  };
  return {
    captured,
    res: {
      set statusCode(value: number) { captured.statusCode = value; },
      get statusCode() { return captured.statusCode; },
      setHeader(name: string, value: string) { captured.headers[name] = value; },
      end(body?: string) { captured.body = body ?? ''; },
    },
  };
}

const provider = (id: string): DatasetProvider => ({
  id,
  title: { zh: id, en: id },
  read: async () => ({ rows: [] }),
});

const INFO: DatasetInfo = {
  id: 'x:y',
  current: 1,
  versions: [1],
  schemas: 'opaque',
  title: { zh: 'x', en: 'y' },
  control: false,
  minIntervalMs: 5000,
  hasSubscribe: false,
};

/** 成功结果；`asOf` 固定，断言不用跟时钟走。 */
const ok = (data: unknown, extra: Record<string, unknown> = {}): DatasetReadResult => ({
  ok: true,
  data,
  asOf: 1,
  ...extra,
});

function deps(overrides: Partial<DatasetRouteDeps> = {}): DatasetRouteDeps {
  return {
    datasets: () => [INFO],
    providerOf: (id) => (id === 'x:y' ? provider(id) : undefined),
    reader: { read: async () => ok({ rows: [] }) },
    ...overrides,
  };
}

const fail = (code: string): DatasetReadResult => ({
  ok: false,
  error: { code: code as never, message: `${code} 说明`, retryable: false },
});

/** 带 JSON 参数的查询串；不手写 `%7B`，免得和解析器一起错。 */
const paramsQuery = (params: unknown): string => `params=${encodeURIComponent(JSON.stringify(params))}`;

describe('handleDatasetRoute', () => {
  it('不是 /datasets 的路径 → false，不写响应', async () => {
    const { res, captured } = fakeResponse();
    const handled = await handleDatasetRoute(fakeRequest({ url: '/router/history' }), res, '/router/history', deps());
    expect(handled).toBe(false);
    expect(captured.statusCode).toBe(0);
    expect(captured.body).toBe('');
  });

  it('非本机调用方 → 403，连目录都不给', async () => {
    const { res, captured } = fakeResponse();
    const datasets = vi.fn(() => [INFO]);
    const handled = await handleDatasetRoute(
      fakeRequest({ address: '10.0.0.7', url: '/datasets' }),
      res,
      '/datasets',
      deps({ datasets }),
    );
    expect(handled).toBe(true);
    expect(captured.statusCode).toBe(403);
    expect(JSON.parse(captured.body)).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    expect(datasets).not.toHaveBeenCalled();
  });

  it('GET /datasets → 200 + DatasetInfo[]', async () => {
    const { res, captured } = fakeResponse();
    const handled = await handleDatasetRoute(
      fakeRequest({ url: '/datasets' }),
      res,
      '/datasets',
      deps(),
    );
    expect(handled).toBe(true);
    expect(captured.statusCode).toBe(200);
    expect(captured.headers['content-type']).toContain('application/json');
    expect(JSON.parse(captured.body)).toEqual({ ok: true, data: [INFO] });
  });

  it('GET /datasets/:id?params=<json> → 200 + read 结果透传', async () => {
    const { res, captured } = fakeResponse();
    const read = vi.fn(async (_provider: DatasetProvider, _params: unknown) => ok({ rows: [1] }));
    const handled = await handleDatasetRoute(
      fakeRequest({ url: `/datasets/x:y?${paramsQuery({ market: 'etf', limit: 2 })}` }),
      res,
      '/datasets/x:y',
      deps({ reader: { read } }),
    );
    expect(handled).toBe(true);
    expect(captured.statusCode).toBe(200);
    expect(JSON.parse(captured.body)).toEqual({ ok: true, data: { rows: [1] }, asOf: 1 });
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0]![1]).toEqual({ market: 'etf', limit: 2 });
  });

  it('缺 params → 按 {} 读；stale 也透传', async () => {
    const { res, captured } = fakeResponse();
    const read = vi.fn(async (_provider: DatasetProvider, _params: unknown) => ok({ rows: [] }, { stale: true }));
    await handleDatasetRoute(
      fakeRequest({ url: '/datasets/x:y' }),
      res,
      '/datasets/x:y',
      deps({ reader: { read } }),
    );
    expect(read.mock.calls[0]![1]).toEqual({});
    expect(JSON.parse(captured.body)).toMatchObject({ ok: true, stale: true });
  });

  it('params 不是合法 JSON 对象 → 400，且不打上游', async () => {
    for (const raw of ['{', '[1]', '"x"', 'null', '{"a":undefined}']) {
      const { res, captured } = fakeResponse();
      const read = vi.fn(async (_provider: DatasetProvider, _params: unknown) => ok({ rows: [] }));
      const handled = await handleDatasetRoute(
        fakeRequest({ url: `/datasets/x:y?params=${encodeURIComponent(raw)}` }),
        res,
        '/datasets/x:y',
        deps({ reader: { read } }),
      );
      expect(handled).toBe(true);
      expect(captured.statusCode).toBe(400);
      expect(JSON.parse(captured.body)).toMatchObject({ ok: false, error: { code: 'bad-request' } });
      expect(read).not.toHaveBeenCalled();
    }
  });

  it('未注册的 dataset → 404，且不打上游', async () => {
    const { res, captured } = fakeResponse();
    const read = vi.fn(async (_provider: DatasetProvider, _params: unknown) => ok({ rows: [] }));
    await handleDatasetRoute(
      fakeRequest({ url: '/datasets/x:none' }),
      res,
      '/datasets/x:none',
      deps({ reader: { read } }),
    );
    expect(captured.statusCode).toBe(404);
    expect(JSON.parse(captured.body)).toMatchObject({ ok: false, error: { code: 'not-covered' } });
    expect(read).not.toHaveBeenCalled();
  });

  it('reader 的失败码映射到 HTTP：bad-request 400、not-covered 404、rate-limited 429、upstream-error 502', async () => {
    for (const [code, status] of [
      ['bad-request', 400],
      ['not-covered', 404],
      ['rate-limited', 429],
      ['upstream-error', 502],
    ] as const) {
      const { res, captured } = fakeResponse();
      await handleDatasetRoute(
        fakeRequest({ url: '/datasets/x:y' }),
        res,
        '/datasets/x:y',
        deps({ reader: { read: async () => fail(code) } }),
      );
      expect(captured.statusCode).toBe(status);
      expect(JSON.parse(captured.body)).toMatchObject({ ok: false, error: { code } });
    }
  });

  it('只接受 GET/HEAD：其它方法 405', async () => {
    const { res, captured } = fakeResponse();
    await handleDatasetRoute(
      fakeRequest({ method: 'POST', url: '/datasets' }),
      res,
      '/datasets',
      deps(),
    );
    expect(captured.statusCode).toBe(405);
    expect(JSON.parse(captured.body)).toMatchObject({ ok: false, error: { code: 'method-not-allowed' } });
  });

  it('HEAD → 同样的状态与头，但没有 body', async () => {
    const { res, captured } = fakeResponse();
    await handleDatasetRoute(
      fakeRequest({ method: 'HEAD', url: '/datasets/x:y' }),
      res,
      '/datasets/x:y',
      deps(),
    );
    expect(captured.statusCode).toBe(200);
    expect(captured.headers['content-type']).toContain('application/json');
    expect(captured.body).toBe('');
  });

  it('嵌套路径不归它管 → false（交给上层 404）', async () => {
    const { res, captured } = fakeResponse();
    const handled = await handleDatasetRoute(
      fakeRequest({ url: '/datasets/x:y/extra' }),
      res,
      '/datasets/x:y/extra',
      deps(),
    );
    expect(handled).toBe(false);
    expect(captured.statusCode).toBe(0);
  });
});
