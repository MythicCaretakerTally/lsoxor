import { describe, expect, it } from 'vitest';
import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  attachmentOf,
  latestYearOf,
  pbcDatasets,
  topicUrlOf,
  yearLinksOf,
} from '../src/host/datasets.ts';
import { PBC_STATS_INDEX, SOCIAL_FINANCING_DATASET } from '../src/shared/datasets.ts';
import { HEADER, ROWS_2024, ROWS_2026, workbookOf } from './fixtures.ts';

/** 首页：2026 在前面，2024 用数字栏目 id。 */
const INDEX_HTML = [
  "<a href='/diaochatongjisi/116219/116319/2026ntjsj/index.html' class='guidlevel01_style1'>2026年统计数据</a>",
  "<a href='/diaochatongjisi/116219/116319/5225358/index.html' class='guidlevel01_style1'>2024年统计数据</a>",
  "<a href='/diaochatongjisi/116219/116319/2026ntjsj/index.html'>2026年统计数据</a>",
].join('');

const YEAR_2026_URL = 'https://www.pbc.gov.cn/diaochatongjisi/116219/116319/2026ntjsj/index.html';
const TOPIC_2026_URL = 'https://www.pbc.gov.cn/diaochatongjisi/116219/116319/2026ntjsj/shrzgm/index.html';
const ATTACH_2026 = 'https://www.pbc.gov.cn/diaochatongjisi/attachDir/2026/11/2026111318073484632.xlsx';
const YEAR_2024_URL = 'https://www.pbc.gov.cn/diaochatongjisi/116219/116319/5225358/index.html';
const TOPIC_2024_URL = 'https://www.pbc.gov.cn/diaochatongjisi/116219/116319/5225358/5225359/index.html';
const ATTACH_2024 = 'https://www.pbc.gov.cn/diaochatongjisi/attachDir/2025/11/2025111416252488839.xlsx';

/** 专题页：增量表在前，存量表在后；附件直链必须取增量表那一段的。 */
function topicPageOf(increment: string, stock: string): string {
  return [
    '<div class="titp20">社会融资规模增量统计表 <br> Aggregate Financing to the Real Economy (Flow)</div>',
    `<a href="${increment}">xls</a>`,
    '<div class="titp20">社会融资规模存量统计表 <br> Aggregate Financing to the Real Economy (Stock)</div>',
    `<a href="${stock}">xls</a>`,
  ].join('');
}

const TOPIC_2026 = topicPageOf(ATTACH_2026, '/diaochatongjisi/attachDir/2026/11/2026111318075764273.xlsx');
const TOPIC_2024 = topicPageOf(ATTACH_2024, '/diaochatongjisi/attachDir/2025/11/2025111416251551316.pdf');

/** 一次假应答。 */
interface Reply {
  readonly status?: number;
  readonly body?: string;
  readonly bytes?: Uint8Array;
}

/** 按 URL 精确命中的假出站面；未命中一律 404。 */
function fakePort(routes: ReadonlyMap<string, Reply>): { port: EgressPort; urls: string[] } {
  const urls: string[] = [];
  const port = {
    async fetchJson(url: string) {
      urls.push(url);
      const reply = routes.get(url);
      if (reply === undefined) return { status: 404, body: undefined, bytes: undefined };
      return {
        status: reply.status ?? 200,
        body: undefined,
        ...(reply.bytes === undefined
          ? { bytes: new TextEncoder().encode(reply.body ?? '') }
          : { bytes: reply.bytes }),
      };
    },
  } as unknown as EgressPort;
  return { port, urls };
}

/** 完整四跳：首页 → 年份页 → 专题页 → 附件。 */
function routesOf(): Map<string, Reply> {
  return new Map<string, Reply>([
    [PBC_STATS_INDEX, { body: INDEX_HTML }],
    [YEAR_2026_URL, { body: '<a href="/diaochatongjisi/116219/116319/2026ntjsj/shrzgm/index.html">社会融资规模</a>' }],
    [TOPIC_2026_URL, { body: TOPIC_2026 }],
    [ATTACH_2026, { bytes: workbookOf(ROWS_2026) }],
    [YEAR_2024_URL, { body: '<a href="/diaochatongjisi/116219/116319/5225358/5225359/index.html">社会融资规模</a>' }],
    [TOPIC_2024_URL, { body: TOPIC_2024 }],
    [ATTACH_2024, { bytes: workbookOf(ROWS_2024) }],
  ]);
}

/** 取唯一的 provider。 */
function providerOf(): DatasetProvider {
  const found = pbcDatasets().find((one) => one.id === SOCIAL_FINANCING_DATASET);
  if (found === undefined) throw new Error(`没有 ${SOCIAL_FINANCING_DATASET}`);
  return found;
}

/** 读一次。 */
function read(provider: DatasetProvider, params: Record<string, unknown>, port: EgressPort): Promise<unknown> {
  return provider.read({ params, port, signal: new AbortController().signal });
}

describe('声明', () => {
  it('两个 dataset，都是月频快照节奏', () => {
    const all = pbcDatasets();
    expect(all.map((one) => one.id)).toEqual([SOCIAL_FINANCING_DATASET, 'pbc:money-supply']);
    for (const one of all) {
      expect(one.minIntervalMs).toBe(6 * 60 * 60 * 1000);
      expect(one.cacheTtlMs).toBe(12 * 60 * 60 * 1000);
      expect(one.subscribe).toBeUndefined();
    }
    expect(all[0]?.params).toHaveProperty('year');
    // 货币供应量只读最新一期，没有参数。
    expect(all[1]?.params).toBeUndefined();
  });
});

describe('三级跳', () => {
  it('缺省取官网最近一年：首页 → 年份页 → 专题页 → 附件', async () => {
    const routes = routesOf();
    const fake = fakePort(routes);
    const payload = await read(providerOf(), {}, fake.port) as { year: number; rows: Array<{ month: string; total: number }> };
    expect(fake.urls).toEqual([PBC_STATS_INDEX, YEAR_2026_URL, TOPIC_2026_URL, ATTACH_2026]);
    expect(payload.year).toBe(2026);
    expect(payload.rows).toHaveLength(10);
    expect(payload.rows[0]).toMatchObject({ month: '2026-01', total: 72185 });
    expect(payload.rows[9]).toMatchObject({ month: '2026-10', total: 11429 });
  });

  it('指定 2024：走数字栏目 id，12 个月齐全', async () => {
    const fake = fakePort(routesOf());
    const payload = await read(providerOf(), { year: 2024 }, fake.port) as { year: number; rows: Array<{ month: string; total: number }> };
    expect(fake.urls).toEqual([PBC_STATS_INDEX, YEAR_2024_URL, TOPIC_2024_URL, ATTACH_2024]);
    expect(payload.year).toBe(2024);
    expect(payload.rows).toHaveLength(12);
    expect(payload.rows[0]).toMatchObject({ month: '2024-01', total: 64734 });
  });
});

describe('参数', () => {
  it('2020 及更早是旧版式：bad-args，且不发请求', async () => {
    const fake = fakePort(routesOf());
    await expect(read(providerOf(), { year: 2020 }, fake.port)).rejects.toMatchObject({ code: 'bad-args' });
    expect(fake.urls).toEqual([]);
  });

  it('非整数年份是 bad-args', async () => {
    const fake = fakePort(routesOf());
    for (const year of ['2026', 2026.5, null]) {
      await expect(read(providerOf(), { year }, fake.port)).rejects.toMatchObject({ code: 'bad-args' });
    }
    expect(fake.urls).toEqual([]);
  });

  it('官网没建那一年的栏目是 not-covered', async () => {
    const fake = fakePort(routesOf());
    await expect(read(providerOf(), { year: 2027 }, fake.port)).rejects.toMatchObject({ code: 'not-covered' });
    expect(fake.urls).toEqual([PBC_STATS_INDEX]);
  });
});

describe('页面结构', () => {
  it('专题页没有增量表这一段是 upstream-error', async () => {
    const routes = routesOf();
    routes.set(TOPIC_2026_URL, { body: '<div>社会融资规模存量统计表</div><a href="/x.xlsx">xls</a>' });
    await expect(read(providerOf(), {}, fakePort(routes).port)).rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('增量表这一段没有 Excel 附件是 not-covered', async () => {
    const routes = routesOf();
    routes.set(TOPIC_2026_URL, { body: '<div>社会融资规模增量统计表</div><a href="/x.pdf">pdf</a>' });
    await expect(read(providerOf(), {}, fakePort(routes).port)).rejects.toMatchObject({ code: 'not-covered' });
  });

  it('年份页没有「社会融资规模」专题是 not-covered', async () => {
    const routes = routesOf();
    routes.set(YEAR_2026_URL, { body: '<a href="/other/index.html">货币统计概览</a>' });
    await expect(read(providerOf(), {}, fakePort(routes).port)).rejects.toMatchObject({ code: 'not-covered' });
  });

  it('首页没有年份链接是 upstream-error', async () => {
    const routes = routesOf();
    routes.set(PBC_STATS_INDEX, { body: '<html><body>维护中</body></html>' });
    await expect(read(providerOf(), {}, fakePort(routes).port)).rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('表头变了是 upstream-error', async () => {
    const routes = routesOf();
    const broken = [...HEADER] as string[];
    broken[2] = '人民币贷款（新口径）';
    routes.set(ATTACH_2026, { bytes: workbookOf(ROWS_2026, { header: broken }) });
    await expect(read(providerOf(), {}, fakePort(routes).port)).rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('一年还没有任何已发布月份是 not-covered', async () => {
    const routes = routesOf();
    routes.set(ATTACH_2026, { bytes: workbookOf([[2026.01], [2026.02]]) });
    await expect(read(providerOf(), {}, fakePort(routes).port)).rejects.toMatchObject({ code: 'not-covered' });
  });
});

describe('失败分类', () => {
  it('附件 429 是 rate-limited', async () => {
    const routes = routesOf();
    routes.set(ATTACH_2026, { status: 429 });
    await expect(read(providerOf(), {}, fakePort(routes).port)).rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('附件 404 是 not-covered', async () => {
    const routes = routesOf();
    routes.delete(ATTACH_2026);
    await expect(read(providerOf(), {}, fakePort(routes).port)).rejects.toMatchObject({ code: 'not-covered' });
  });

  it('5xx 是 upstream-error', async () => {
    const routes = routesOf();
    routes.set(ATTACH_2026, { status: 503 });
    await expect(read(providerOf(), {}, fakePort(routes).port)).rejects.toMatchObject({ code: 'upstream-error' });
  });
});

describe('链接提取', () => {
  it('年份链接绝对化并按年去重', () => {
    const links = yearLinksOf(INDEX_HTML);
    expect(links).toEqual([
      { year: 2026, url: YEAR_2026_URL },
      { year: 2024, url: YEAR_2024_URL },
    ]);
    expect(latestYearOf(links)).toBe(2026);
  });

  it('专题链接只认「社会融资规模」', () => {
    expect(topicUrlOf('<a href="/a">社会融资规模</a><a href="/b">社会融资规模存量</a>')).toBe('https://www.pbc.gov.cn/a');
    expect(topicUrlOf('<a href="/b">社会融资规模存量</a>')).toBeUndefined();
  });

  it('附件只取增量表那一段，存量表的链接不混进来', () => {
    expect(attachmentOf(TOPIC_2026)).toEqual({ section: true, url: ATTACH_2026 });
    expect(attachmentOf('<div>社会融资规模存量统计表</div>')).toEqual({ section: false });
  });
});
