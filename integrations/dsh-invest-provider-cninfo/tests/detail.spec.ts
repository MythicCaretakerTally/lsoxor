// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import type { DetailFetchJson, DetailPorts } from 'dsh-invest';
import { cninfoDetailProvider, stockCodeOf } from '../src/host/detail.ts';

const NOW = Date.parse('2026-11-18T10:00:00+08:00');
const ORG_MAP = { stockList: [{ code: '600519', orgId: 'gssh0600519' }, { code: '000001', orgId: 'gssz0000001' }] };

function row(id: string, over: Record<string, unknown> = {}) {
  return {
    announcementId: id,
    announcementTitle: `<em>公告</em>${id}`,
    announcementTime: Date.parse('2026-11-17T18:00:00+08:00'),
    announcementTypeName: '年度报告',
    adjunctUrl: `finalpage/2026-11-17/${id}.PDF`,
    secName: '贵州茅台',
    ...over,
  };
}

/** 出站替身：映射表与查询分开应答，并记下每次调用。 */
function stub(options: { rows?: unknown[] | null; status?: number; map?: unknown; queryStatus?: number } = {}) {
  const calls: Array<{ url: string; init?: { method?: string; body?: string } }> = [];
  const fetchJson: DetailFetchJson = async (url, init) => {
    calls.push({ url, ...(init === undefined ? {} : { init: init as { method?: string; body?: string } }) });
    if (url.includes('szse_stock.json')) {
      return { status: 200, body: options.map ?? ORG_MAP };
    }
    if (options.queryStatus !== undefined) return { status: options.queryStatus, body: null };
    if (options.status !== undefined) return { status: options.status, body: null };
    const rows = options.rows === undefined ? [row('1'), row('2')] : options.rows;
    return { status: 200, body: { totalAnnouncement: Array.isArray(rows) ? rows.length : 0, hasMore: false, announcements: rows } };
  };
  return { calls, fetchJson };
}

function ports(fetchJson: DetailFetchJson): DetailPorts {
  return { fetchJson, now: () => NOW, warn: () => {} };
}

function query(over: Partial<{ venue: string; ticker: string; limit: number; cursor: string }> = {}) {
  return { venue: over.venue ?? 'tencent', ticker: over.ticker ?? '600519', locale: 'zh' as const, ...(over.limit === undefined ? {} : { limit: over.limit }), ...(over.cursor === undefined ? {} : { cursor: over.cursor }) };
}

describe('stockCodeOf', () => {
  it.each([
    ['600519', '600519'],
    ['sh600519', '600519'],
    ['600519.SH', '600519'],
    ['bj920982', '920982'],
  ])('%s → %s', (raw, expected) => {
    expect(stockCodeOf(raw)).toBe(expected);
  });

  it.each(['BTCUSDT', '60051', 'AAPL'])('认不出 %s', (raw) => {
    expect(stockCodeOf(raw)).toBeUndefined();
  });
});

describe('cninfo announcements', () => {
  it('先查映射表再查公告，映射表只查一次', async () => {
    const { calls, fetchJson } = stub();
    const provider = cninfoDetailProvider();
    await provider.announcements!(query(), ports(fetchJson));
    await provider.announcements!(query({ ticker: '000001' }), ports(fetchJson));

    const mapCalls = calls.filter((one) => one.url.includes('szse_stock.json'));
    expect(mapCalls).toHaveLength(1);
    const queries = calls.filter((one) => one.url.includes('hisAnnouncement'));
    expect(queries).toHaveLength(2);
    expect(queries[0]!.init?.method).toBe('POST');
    expect(queries[0]!.init?.body).toContain('stock=600519%2Cgssh0600519');
    expect(queries[0]!.init?.body).toContain('pageNum=1');
    expect(queries[1]!.init?.body).toContain('stock=000001%2Cgssz0000001');
  });

  it('把公告折成 NewsItem：kind=announcement、PDF 直链、标题去标签', async () => {
    const { fetchJson } = stub({ rows: [row('9')] });
    const result = await cninfoDetailProvider().announcements!(query(), ports(fetchJson));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.items[0]).toMatchObject({
      id: '9',
      title: '公告9',
      kind: 'announcement',
      source: '贵州茅台',
      url: 'https://static.cninfo.com.cn/finalpage/2026-11-17/9.PDF',
      summary: '年度报告',
    });
    expect(result.asOf).toBe(Date.parse('2026-11-17T18:00:00+08:00'));
  });

  it('announcements:null 是合法空集（这只标的没有公告），不是错误', async () => {
    const { fetchJson } = stub({ rows: null });
    const result = await cninfoDetailProvider().announcements!(query(), ports(fetchJson));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.items).toEqual([]);
    expect(result.asOf).toBe(NOW);
  });

  it('hasMore 给下一页游标；limit 折成 pageSize', async () => {
    const { calls, fetchJson } = stub({
      rows: [row('1'), row('2'), row('3')],
    });
    const provider = cninfoDetailProvider();
    // 换一个带 hasMore 的响应。
    const withMore: DetailFetchJson = async (url, init) => {
      calls.push({ url, ...(init === undefined ? {} : { init: init as { method?: string; body?: string } }) });
      if (url.includes('szse_stock.json')) return { status: 200, body: ORG_MAP };
      return { status: 200, body: { totalAnnouncement: 3, hasMore: true, announcements: [row('1'), row('2'), row('3')] } };
    };
    void fetchJson;
    const result = await provider.announcements!(query({ limit: 3 }), ports(withMore));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.nextCursor).toBe('4');
    expect(calls.find((one) => one.url.includes('hisAnnouncement'))!.init?.body).toContain('pageSize=3');
  });

  it('cursor 透传成 pageNum', async () => {
    const { calls, fetchJson } = stub();
    await cninfoDetailProvider().announcements!(query({ cursor: '3' }), ports(fetchJson));
    expect(calls.find((one) => one.url.includes('hisAnnouncement'))!.init?.body).toContain('pageNum=3');
  });

  it('映射表里没有这只票 → not-covered', async () => {
    const { fetchJson } = stub();
    const result = await cninfoDetailProvider().announcements!(query({ ticker: '300750' }), ports(fetchJson));
    expect(result).toMatchObject({ ok: false, code: 'not-covered' });
  });

  it('映射表读失败 → upstream-error 且可重试（失败不缓存）', async () => {
    let attempts = 0;
    const fetchJson: DetailFetchJson = async (url) => {
      if (url.includes('szse_stock.json')) {
        attempts += 1;
        return attempts === 1 ? { status: 500, body: null } : { status: 200, body: ORG_MAP };
      }
      return { status: 200, body: { announcements: [row('1')] } };
    };
    const provider = cninfoDetailProvider();
    const first = await provider.announcements!(query(), ports(fetchJson));
    expect(first).toMatchObject({ ok: false, code: 'upstream-error', retryable: true });
    const second = await provider.announcements!(query(), ports(fetchJson));
    expect(second.ok).toBe(true);
    expect(attempts).toBe(2);
  });

  it('429 / 404 的分类', async () => {
    const tooMany = await cninfoDetailProvider().announcements!(query(), ports(stub({ queryStatus: 429 }).fetchJson));
    expect(tooMany).toMatchObject({ ok: false, code: 'rate-limited', retryable: true });
    const missing = await cninfoDetailProvider().announcements!(query(), ports(stub({ queryStatus: 404 }).fetchJson));
    expect(missing).toMatchObject({ ok: false, code: 'not-covered' });
  });

  it('announcements 结构变了 → upstream-error，不当空表', async () => {
    const { fetchJson } = stub({ rows: undefined });
    const bad: DetailFetchJson = async (url) => (url.includes('szse_stock.json')
      ? { status: 200, body: ORG_MAP }
      : { status: 200, body: { announcements: { oops: true } } });
    void fetchJson;
    const result = await cninfoDetailProvider().announcements!(query(), ports(bad));
    expect(result).toMatchObject({ ok: false, code: 'upstream-error' });
  });

  it('非 A 股 venue / 非个股代码 → not-covered，且不发请求', async () => {
    const spy = vi.fn(async () => ({ status: 200, body: ORG_MAP }));
    const fetchJson = spy as unknown as DetailFetchJson;
    const provider = cninfoDetailProvider();
    expect(provider.accepts({ venue: 'binance', ticker: '600519' })).toBe(false);
    expect(provider.accepts({ venue: 'tencent', ticker: '510300' })).toBe(false);
    expect(provider.accepts({ venue: 'tencent', ticker: '600519' })).toBe(true);
    const result = await provider.announcements!(query({ venue: 'fmp' }), ports(fetchJson));
    expect(result).toMatchObject({ ok: false, code: 'not-covered' });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('互动问答（profile）', () => {
  /** 两步替身：lookup 换 secid，question 出问答行。 */
  function irmStub(options: { secid?: string | null; rows?: unknown[] | null; status?: number }) {
    const calls: Array<{ url: string; body?: string }> = [];
    const fetchJson: DetailFetchJson = async (url, init) => {
      calls.push({ url, ...(init?.body === undefined ? {} : { body: init.body }) });
      if (url.includes('queryKeyboardInfo')) {
        return { status: 200, body: { data: options.secid === null ? [] : [{ secid: options.secid ?? '9900000001' }] } };
      }
      if (options.status !== undefined) return { status: options.status, body: null };
      const rows = options.rows === undefined
        ? [{ pubDate: Date.parse('2026-11-17T09:00:00+08:00'), mainContent: '<p>请问分红何时到账？</p>', attachedContent: '<p>已到账。</p>' }]
        : options.rows;
      return { status: 200, body: { rows } };
    };
    return { calls, fetchJson };
  }

  it('两步各自 POST：先换 secid（keyWord=代码），再带 stockcode/orgId 取问答', async () => {
    const { calls, fetchJson } = irmStub({});
    const result = await cninfoDetailProvider().profile!(query({ ticker: '000001' }), ports(fetchJson));
    expect(result.ok).toBe(true);
    expect(calls[0]!.url).toContain('queryKeyboardInfo');
    expect(calls[0]!.body).toContain('keyWord=000001');
    expect(calls[1]!.url).toContain('stockcode=000001');
    expect(calls[1]!.url).toContain('orgId=9900000001');
  });

  it('折成一张表：日期/提问/回复，标题是「投资者互动」', async () => {
    const { fetchJson } = irmStub({});
    const result = await cninfoDetailProvider().profile!(query({ ticker: '000001' }), ports(fetchJson));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const doc = result.data as unknown as { title: string; sections: Array<{ kind: string; rows: string[][] }> };
    expect(doc.title).toBe('投资者互动');
    expect(doc.sections[0]!.kind).toBe('table');
    expect(doc.sections[0]!.rows[0]).toEqual(['2026-11-17', '请问分红何时到账？', '已到账。']);
  });

  it('换不到公司 / 没有问答 → not-covered（合并时会被跳过，不留空段）', async () => {
    const noCompany = await cninfoDetailProvider().profile!(query({ ticker: '600519' }), ports(irmStub({ secid: null }).fetchJson));
    expect(noCompany).toMatchObject({ ok: false, code: 'not-covered' });
    const noRows = await cninfoDetailProvider().profile!(query({ ticker: '000001' }), ports(irmStub({ rows: [] }).fetchJson));
    expect(noRows).toMatchObject({ ok: false, code: 'not-covered' });
  });

  it('rows 结构变了 → upstream-error，不当空表', async () => {
    const { fetchJson } = irmStub({ rows: undefined });
    const bad: DetailFetchJson = async (url) => (url.includes('queryKeyboardInfo')
      ? { status: 200, body: { data: [{ secid: '1' }] } }
      : { status: 200, body: { rows: { oops: true } } });
    void fetchJson;
    expect(await cninfoDetailProvider().profile!(query(), ports(bad))).toMatchObject({ ok: false, code: 'upstream-error' });
  });

  it('429 → rate-limited', async () => {
    const { fetchJson } = irmStub({ status: 429 });
    expect(await cninfoDetailProvider().profile!(query(), ports(fetchJson)))
      .toMatchObject({ ok: false, code: 'rate-limited', retryable: true });
  });
});
