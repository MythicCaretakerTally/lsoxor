// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { DatasetReadContext, EgressPort } from 'dsh-invest';
import { CninfoError, cninfoDatasets, parseSearch } from '../src/host/datasets.ts';
import { ANNOUNCEMENT_SEARCH_DATASET } from '../src/shared/datasets.ts';

/** 一条命中；标题带高亮标签。 */
const HIT = {
  announcementId: '1225710192',
  secCode: '603977',
  secName: '国泰集团',
  announcementTitle: '关于以集中竞价交易方式<em>回购</em>股份的预案',
  announcementTime: 1796400000000,
  adjunctUrl: 'finalpage/2026-12-05/1225710192.PDF',
};

/** 记下请求的出站替身。 */
function fakePort(body: unknown, status = 200): {
  port: EgressPort;
  calls: Array<{ url: string; init?: { readonly method?: string; readonly body?: string } }>;
} {
  const calls: Array<{ url: string; init?: { readonly method?: string; readonly body?: string } }> = [];
  return {
    calls,
    port: {
      async fetchJson(url: string, init?: { readonly method?: string; readonly body?: string }) {
        calls.push({ url, ...(init === undefined ? {} : { init }) });
        return { status, body };
      },
    } as unknown as EgressPort,
  };
}

function provider() {
  const found = cninfoDatasets().find((one) => one.id === ANNOUNCEMENT_SEARCH_DATASET);
  if (found === undefined) throw new Error('没有公告检索 dataset');
  return found;
}

function read(params: Record<string, unknown>, port: EgressPort): Promise<unknown> {
  const ctx: DatasetReadContext = { params, port, signal: new AbortController().signal };
  return provider().read(ctx);
}

describe('巨潮公告全文检索', () => {
  it('剥掉高亮标签，给 PDF 直链与北京日期', () => {
    const payload = parseSearch({ totalAnnouncement: 171934, announcements: [HIT] }, '回购');
    expect(payload).toMatchObject({ keyword: '回购', total: 171934 });
    expect(payload.rows).toEqual([{
      id: '1225710192',
      ticker: '603977',
      name: '国泰集团',
      title: '关于以集中竞价交易方式回购股份的预案',
      publishedAt: '2026-12-05',
      url: 'https://static.cninfo.com.cn/finalpage/2026-12-05/1225710192.PDF',
    }]);
  });

  it('announcements:null 是空表，不是故障', () => {
    expect(parseSearch({ announcements: null }, '回购')).toEqual({ keyword: '回购', rows: [] });
  });

  it('结构变了要抛，不是静默空', () => {
    expect(() => parseSearch({ announcements: 'x' }, '回购')).toThrow(/announcements/);
    expect(() => parseSearch(null, '回购')).toThrow(/不是对象/);
  });

  it('请求是表单 POST，searchkey 与 limit 进 body', async () => {
    const fake = fakePort({ announcements: [] });
    await read({ keyword: '回购', limit: 5 }, fake.port);
    expect(fake.calls[0]?.url).toContain('/new/hisAnnouncement/query');
    expect(fake.calls[0]?.init?.method).toBe('POST');
    const body = new URLSearchParams(fake.calls[0]?.init?.body ?? '');
    expect(body.get('searchkey')).toBe('回购');
    expect(body.get('pageSize')).toBe('5');
    expect(body.get('stock')).toBe('');
  });

  it('keyword 必填、超长与 limit 夹取', async () => {
    await expect(read({}, fakePort({}).port)).rejects.toMatchObject({ code: 'bad-args' });
    await expect(read({ keyword: '   ' }, fakePort({}).port)).rejects.toMatchObject({ code: 'bad-args' });
    await expect(read({ keyword: 'x'.repeat(41) }, fakePort({}).port)).rejects.toMatchObject({ code: 'bad-args' });

    const fake = fakePort({ announcements: [] });
    await read({ keyword: '回购', limit: 999 }, fake.port);
    const body = new URLSearchParams(fake.calls[0]?.init?.body ?? '');
    expect(body.get('pageSize')).toBe('50');
  });

  it('429 折 rate-limited，5xx 折 upstream-error', async () => {
    await expect(read({ keyword: '回购' }, fakePort({}, 429).port))
      .rejects.toBeInstanceOf(CninfoError);
    await expect(read({ keyword: '回购' }, fakePort({}, 503).port)).rejects.toMatchObject({ code: 'upstream-error' });
  });
});
