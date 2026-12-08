import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { DatasetProvider, EgressPort } from 'dsh-invest';
import { chinamoneyDatasets, repoFixingParamsOf, repoFixingUrl } from '../src/host/datasets.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

const FRR = fixture('frr.csv');
const FDR = fixture('fdr.csv');

/** 每个请求记一笔，断言 URL 与请求头。 */
interface Call {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>> | undefined;
}

/** 假出站面：按 URL 命中给出应答，未命中的一律 404。 */
function portOf(
  routes: ReadonlyArray<{ readonly match: string; readonly status?: number; readonly body?: unknown }>,
  calls: Call[],
): EgressPort {
  return {
    async fetchJson(url: string, init?: { readonly headers?: Readonly<Record<string, string>> }) {
      calls.push({ url, headers: init?.headers });
      const hit = routes.find((one) => url.includes(one.match));
      if (hit === undefined) return { status: 404, body: '' };
      return { status: hit.status ?? 200, body: hit.body === undefined ? '' : hit.body };
    },
  } as unknown as EgressPort;
}

/** 取唯一的 dataset。 */
function datasetOf(options: Parameters<typeof chinamoneyDatasets>[0] = {}): DatasetProvider {
  const found = chinamoneyDatasets(options).find((one) => one.id === 'chinamoney:repo-fixing');
  if (found === undefined) throw new Error('没有 chinamoney:repo-fixing');
  return found;
}

/** 读一次。 */
async function read(
  provider: DatasetProvider,
  params: Readonly<Record<string, unknown>> = {},
  port: EgressPort = portOf([], []),
): Promise<unknown> {
  return provider.read({ params, port, signal: new AbortController().signal });
}

describe('URL', () => {
  it('两个口径各一个文件', () => {
    expect(repoFixingUrl('FR')).toBe(
      'https://www.chinamoney.com.cn/r/cms/www/chinamoney/data/currency/frr-chrt.csv',
    );
    expect(repoFixingUrl('FDR')).toBe(
      'https://www.chinamoney.com.cn/r/cms/www/chinamoney/data/currency/fdr-chrt.csv',
    );
  });
});

describe('参数', () => {
  it('缺省：FR + limit 250', () => {
    expect(repoFixingParamsOf({})).toEqual({ kind: 'FR', limit: 250 });
  });

  it('kind 大小写不敏感', () => {
    expect(repoFixingParamsOf({ kind: 'fdr' }).kind).toBe('FDR');
  });

  it('坏 kind / 坏 limit 都是 bad-args', () => {
    for (const params of [{ kind: 'FR1' }, { kind: 7 }, { kind: '' }, { limit: 0 }, { limit: 2001 }, { limit: 1.5 }]) {
      expect(() => repoFixingParamsOf(params)).toThrow(/kind|limit/);
    }
  });
});

describe('读取', () => {
  it('缺省取 FR，载荷是升序、带 kind', async () => {
    const calls: Call[] = [];
    const payload = await read(datasetOf(), {}, portOf([{ match: 'frr-chrt.csv', body: FRR }], calls)) as {
      kind: string;
      rows: Array<{ date: string }>;
    };
    expect(payload.kind).toBe('FR');
    expect(payload.rows[0]?.date).toBe('2026-11-27');
    expect(payload.rows.at(-1)?.date).toBe('2026-12-04');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain('frr-chrt.csv');
  });

  it('带 Referer 与 UA', async () => {
    const calls: Call[] = [];
    await read(datasetOf(), {}, portOf([{ match: 'frr-chrt.csv', body: FRR }], calls));
    expect(calls[0]?.headers?.['referer']).toBe('https://www.chinamoney.com.cn/chinese/bkfrr/');
    expect(calls[0]?.headers?.['user-agent']).toContain('dsh-invest-provider-chinamoney');
  });

  it('FDR 走另一个文件', async () => {
    const calls: Call[] = [];
    const payload = await read(
      datasetOf(),
      { kind: 'fdr' },
      portOf([{ match: 'fdr-chrt.csv', body: FDR }], calls),
    ) as { kind: string };
    expect(payload.kind).toBe('FDR');
    expect(calls[0]?.url).toContain('fdr-chrt.csv');
  });

  it('limit 取最近的 N 个交易日', async () => {
    const payload = await read(
      datasetOf(),
      { limit: 2 },
      portOf([{ match: 'frr-chrt.csv', body: FRR }], []),
    ) as { rows: Array<{ date: string }> };
    expect(payload.rows.map((one) => one.date)).toEqual(['2026-12-03', '2026-12-04']);
  });

  it('limit 大于行数时给全部', async () => {
    const payload = await read(
      datasetOf(),
      { limit: 2000 },
      portOf([{ match: 'frr-chrt.csv', body: FRR }], []),
    ) as { rows: unknown[] };
    expect(payload.rows).toHaveLength(6);
  });

  it('出站可注入（测试替换 fetch）', async () => {
    const provider = datasetOf({
      fetch: async () => ({ status: 200, body: FRR }),
    });
    const payload = await read(provider) as { rows: unknown[] };
    expect(payload.rows).toHaveLength(6);
  });
});

describe('失败分类', () => {
  it('429 是 rate-limited', async () => {
    await expect(read(datasetOf(), {}, portOf([{ match: 'frr-chrt.csv', status: 429 }], [])))
      .rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('5xx 是 upstream-error', async () => {
    await expect(read(datasetOf(), {}, portOf([{ match: 'frr-chrt.csv', status: 503 }], [])))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('网络失败是 upstream-error', async () => {
    const port = {
      async fetchJson() {
        throw new Error('fetch failed');
      },
    } as unknown as EgressPort;
    await expect(read(datasetOf(), {}, port)).rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('响应体不是文本是 upstream-error', async () => {
    await expect(read(datasetOf(), {}, portOf([{ match: 'frr-chrt.csv', body: { rows: [] } }], [])))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('没有数据行是 upstream-error', async () => {
    await expect(read(datasetOf(), {}, portOf([{ match: 'frr-chrt.csv', body: '\r\n\r\n' }], [])))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('日期重复折成 upstream-error', async () => {
    const body = '2026-12-04,,,,,,1.27,1.3,1.33\n2026-12-04,,,,,,1.28,1.32,1.33\n';
    await expect(read(datasetOf(), {}, portOf([{ match: 'frr-chrt.csv', body }], [])))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});
