// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { beforeEach, describe, expect, it } from 'vitest';
import type { DetailFetchJson, DetailPorts, NewsFeed, ProfileDocument } from 'dsh-invest';
import { secDetailProvider } from '../src/host/detail.ts';
import { clearTickerCache } from '../src/host/tickers.ts';
import { USER_AGENT } from '../src/shared/descriptor.ts';

/*
 * fixture 是真实响应片段（2026-11-28 取 AAPL / CIK0000320193）：
 * 列式数组的字段名、`xsl…/` 文档前缀、空的 primaryDocDescription 都是上游原文。
 */

const NOW = Date.parse('2026-11-28T12:00:00Z');

/** `company_tickers.json` 片段：SEC 的共享类代码用连字符（`BRK-B`）。 */
const TICKERS = {
  '0': { cik_str: 320193, ticker: 'AAPL', title: 'Apple Inc.' },
  '8': { cik_str: 1067983, ticker: 'BRK-B', title: 'BERKSHIRE HATHAWAY INC' },
};

/** 真实最近申报的前 12 行（含 144 / 4 / 8-K / 10-K / 25-NSE / 10-Q）。 */
const ROWS = [
  { accessionNumber: '0001950047-26-011560', filingDate: '2026-11-27', reportDate: '', form: '144', primaryDocument: 'xsl144X01/primary_doc.xml', primaryDocDescription: '', items: '', isXBRL: 0 },
  { accessionNumber: '0001140361-26-045775', filingDate: '2026-11-25', reportDate: '2026-11-24', form: '4', primaryDocument: 'xslF345X06/form4.xml', primaryDocDescription: 'FORM 4', items: '', isXBRL: 0 },
  { accessionNumber: '0001950047-26-011519', filingDate: '2026-11-25', reportDate: '', form: '144', primaryDocument: 'xsl144X01/primary_doc.xml', primaryDocDescription: '', items: '', isXBRL: 0 },
  { accessionNumber: '0001140361-26-044952', filingDate: '2026-11-19', reportDate: '2026-11-17', form: '4', primaryDocument: 'xslF345X06/form4.xml', primaryDocDescription: 'FORM 4', items: '', isXBRL: 0 },
  { accessionNumber: '0001140361-26-044773', filingDate: '2026-11-18', reportDate: '2026-11-16', form: '4', primaryDocument: 'xslF345X06/form4.xml', primaryDocDescription: 'FORM 4', items: '', isXBRL: 0 },
  { accessionNumber: '0001921094-26-001188', filingDate: '2026-11-16', reportDate: '', form: '144', primaryDocument: 'xsl144X01/primary_doc.xml', primaryDocDescription: '', items: '', isXBRL: 0 },
  { accessionNumber: '0001140361-26-043484', filingDate: '2026-11-12', reportDate: '2026-11-10', form: '4', primaryDocument: 'xslF345X06/form4.xml', primaryDocDescription: 'FORM 4', items: '', isXBRL: 0 },
  { accessionNumber: '0001354457-26-001062', filingDate: '2026-11-09', reportDate: '', form: '25-NSE', primaryDocument: 'xslF25X02/primary_doc.xml', primaryDocDescription: '', items: '', isXBRL: 0 },
  { accessionNumber: '0001140361-26-042798', filingDate: '2026-11-09', reportDate: '2026-11-05', form: '8-K', primaryDocument: 'ef20085077_8k.htm', primaryDocDescription: '', items: '8.01,9.01', isXBRL: 1 },
  { accessionNumber: '0000320193-26-000026', filingDate: '2026-11-03', reportDate: '2026-09-26', form: '10-K', primaryDocument: 'aapl-20260926.htm', primaryDocDescription: '10-K', items: '', isXBRL: 1 },
  { accessionNumber: '0000320193-26-000024', filingDate: '2026-11-02', reportDate: '2026-11-02', form: '8-K', primaryDocument: 'aapl-20261102.htm', primaryDocDescription: '8-K', items: '2.02,9.01', isXBRL: 1 },
  { accessionNumber: '0000320193-26-000020', filingDate: '2026-07-31', reportDate: '2026-06-27', form: '10-Q', primaryDocument: 'aapl-20260627.htm', primaryDocDescription: '10-Q', items: '', isXBRL: 1 },
] as const;

/** 列式 recent：每个字段一个等长数组。 */
function recent(rows: readonly (typeof ROWS)[number][] = ROWS) {
  return {
    accessionNumber: rows.map((row) => row.accessionNumber),
    filingDate: rows.map((row) => row.filingDate),
    reportDate: rows.map((row) => row.reportDate),
    form: rows.map((row) => row.form),
    primaryDocument: rows.map((row) => row.primaryDocument),
    primaryDocDescription: rows.map((row) => row.primaryDocDescription),
    items: rows.map((row) => row.items),
    isXBRL: rows.map((row) => row.isXBRL),
  };
}

/** submissions 响应（顶层字段与 filings.recent 都是真实字段名）。 */
function submissionsBody(rows: readonly (typeof ROWS)[number][] = ROWS) {
  return {
    cik: '0000320193',
    entityType: 'operating',
    sic: '3571',
    sicDescription: 'Electronic Computers',
    name: 'Apple Inc.',
    tickers: ['AAPL'],
    exchanges: ['Nasdaq'],
    category: 'Large accelerated filer',
    fiscalYearEnd: '0925',
    stateOfIncorporation: 'CA',
    filings: {
      recent: recent(rows),
      files: [{ name: 'CIK0000320193-submissions-001.json', filingCount: 1278, filingFrom: '1994-01-26', filingTo: '2015-10-05' }],
    },
  };
}

interface StubOptions {
  readonly tickersBody?: unknown;
  readonly tickersStatus?: number;
  readonly submissionsBody?: unknown;
  readonly submissionsStatus?: number;
}

/** 出站替身：映射表与 submissions 分开应答，并记下每次调用。 */
function stub(options: StubOptions = {}) {
  const calls: Array<{ url: string; headers?: Readonly<Record<string, string>> }> = [];
  const fetchJson: DetailFetchJson = async (url, init) => {
    calls.push({ url, ...(init?.headers === undefined ? {} : { headers: init.headers }) });
    if (url.includes('company_tickers.json')) {
      return { status: options.tickersStatus ?? 200, body: options.tickersBody ?? TICKERS };
    }
    return {
      status: options.submissionsStatus ?? 200,
      body: options.submissionsBody ?? submissionsBody(),
    };
  };
  return { calls, fetchJson };
}

function ports(fetchJson: DetailFetchJson): DetailPorts {
  return { fetchJson, now: () => NOW, warn: () => {} };
}

function query(over: Partial<{ venue: string; ticker: string; limit: number; cursor: string; locale: 'zh' | 'en' }> = {}) {
  return {
    venue: over.venue ?? 'fmp',
    ticker: over.ticker ?? 'AAPL',
    locale: over.locale ?? ('zh' as const),
    ...(over.limit === undefined ? {} : { limit: over.limit }),
    ...(over.cursor === undefined ? {} : { cursor: over.cursor }),
  };
}

beforeEach(() => {
  clearTickerCache();
});

describe('accepts（美股 venue 白名单）', () => {
  it.each(['fmp', 'fmp-1d', 'yahoo.us', 'polygon', 'twelvedata', 'alpaca', 'tiingo'])('%s 认领 AAPL', (venue) => {
    expect(secDetailProvider().accepts({ venue, ticker: 'AAPL' })).toBe(true);
  });

  it('非美股 venue 不认领', () => {
    const provider = secDetailProvider();
    expect(provider.accepts({ venue: 'tencent', ticker: 'AAPL' })).toBe(false);
    expect(provider.accepts({ venue: 'binance', ticker: 'AAPL' })).toBe(false);
    expect(provider.accepts({ venue: 'eastmoney', ticker: '600519' })).toBe(false);
  });

  it('ticker 形状：BRK.B 认；小写会规范化；越界 / 空格 / 标点不认', () => {
    const provider = secDetailProvider();
    expect(provider.accepts({ venue: 'fmp', ticker: 'BRK.B' })).toBe(true);
    expect(provider.accepts({ venue: 'fmp', ticker: 'brk.b' })).toBe(true);
    expect(provider.accepts({ venue: 'fmp', ticker: 'aapl' })).toBe(true);
    expect(provider.accepts({ venue: 'fmp', ticker: 'TOOLONGTICK' })).toBe(false);
    expect(provider.accepts({ venue: 'fmp', ticker: 'AA PL' })).toBe(false);
    expect(provider.accepts({ venue: 'fmp', ticker: 'AAPL!' })).toBe(false);
    expect(provider.accepts({ venue: 'fmp', ticker: '' })).toBe(false);
  });
});

describe('announcements', () => {
  it('列式数组按 index 对齐，折成 NewsItem（标题含 form · 描述、归档原文链接）', async () => {
    const { fetchJson } = stub();
    const result = await secDetailProvider().announcements!(query(), ports(fetchJson));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const feed = result.data as NewsFeed;
    expect(feed.items).toHaveLength(12);

    // 第 0 行：144，描述为空 → 标题只有 form；文档带 xsl 前缀原样拼。
    expect(feed.items[0]).toEqual({
      id: '0001950047-26-011560',
      title: '144',
      source: 'SEC EDGAR',
      publishedAt: Date.parse('2026-11-27T00:00:00Z'),
      url: 'https://www.sec.gov/Archives/edgar/data/320193/000195004726011560/xsl144X01/primary_doc.xml',
      kind: 'announcement',
    });
    // 有描述的：form · primaryDocDescription。
    expect(feed.items[8]).toMatchObject({
      id: '0001140361-26-042798',
      title: '8-K',
      url: 'https://www.sec.gov/Archives/edgar/data/320193/000114036126042798/ef20085077_8k.htm',
    });
    expect(feed.items[9]!.title).toBe('10-K · 10-K');
    expect(feed.items[11]!.title).toBe('10-Q · 10-Q');
    expect(feed.items.map((item) => item.id)).toContain('0000320193-26-000020');

    // receipts：[ticker 表, submissions]；UA 必须是带邮箱的那一条。
    expect(feed.nextCursor).toBeUndefined();
    expect(result.asOf).toBe(Date.parse('2026-11-27T00:00:00Z'));
  });

  it('请求 submissions 与 tickers 都带 SEC 要的 UA，且不带 URL 的联系方式', async () => {
    const { calls, fetchJson } = stub();
    await secDetailProvider().announcements!(query(), ports(fetchJson));
    expect(USER_AGENT).toBe('dsh-invest-provider-sec/0.1 (support@dsh-invest.com)');
    expect(calls.map((call) => call.url)).toEqual([
      'https://www.sec.gov/files/company_tickers.json',
      'https://data.sec.gov/submissions/CIK0000320193.json',
    ]);
    for (const call of calls) expect(call.headers?.['user-agent']).toBe(USER_AGENT);
  });

  it('游标是数字偏移：limit 5 → nextCursor 5；第二页取剩下的 2 条且不再给游标', async () => {
    const { fetchJson } = stub();
    const provider = secDetailProvider();
    const first = await provider.announcements!(query({ limit: 5 }), ports(fetchJson));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.data.items).toHaveLength(5);
    expect(first.data.nextCursor).toBe('5');

    const second = await provider.announcements!(query({ limit: 5, cursor: '10' }), ports(fetchJson));
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.data.items.map((item) => item.id)).toEqual([
      '0000320193-26-000024',
      '0000320193-26-000020',
    ]);
    expect(second.data.nextCursor).toBeUndefined();
  });

  it('limit 缺省 20、坏值折成 1；游标坏值按第一页', async () => {
    const { fetchJson } = stub();
    const provider = secDetailProvider();
    const tiny = await provider.announcements!(query({ limit: 0 }), ports(fetchJson));
    expect(tiny.ok).toBe(true);
    if (tiny.ok) expect(tiny.data.items).toHaveLength(1);

    const badCursor = await provider.announcements!(query({ cursor: 'oops' }), ports(fetchJson));
    expect(badCursor.ok).toBe(true);
    if (badCursor.ok) expect(badCursor.data.items[0]?.id).toBe('0001950047-26-011560');
  });

  it('ticker 表只请求一次（进程内 24h 缓存跨两次读）', async () => {
    const { calls, fetchJson } = stub();
    const provider = secDetailProvider();
    await provider.announcements!(query(), ports(fetchJson));
    await provider.announcements!(query({ limit: 2 }), ports(fetchJson));
    expect(calls.filter((call) => call.url.includes('company_tickers.json'))).toHaveLength(1);
    expect(calls.filter((call) => call.url.includes('submissions'))).toHaveLength(2);
  });

  it('BRK.B 用连字符别名命中 BRK-B 的 CIK', async () => {
    const { calls, fetchJson } = stub({ submissionsBody: submissionsBody() });
    const result = await secDetailProvider().announcements!(query({ ticker: 'BRK.B' }), ports(fetchJson));
    expect(result.ok).toBe(true);
    expect(calls.at(-1)!.url).toBe('https://data.sec.gov/submissions/CIK0001067983.json');
  });

  it('未知 ticker → not-covered，且不发 submissions', async () => {
    const { calls, fetchJson } = stub();
    const result = await secDetailProvider().announcements!(query({ ticker: 'ZZZZ' }), ports(fetchJson));
    expect(result).toMatchObject({ ok: false, code: 'not-covered' });
    expect(calls.some((call) => call.url.includes('submissions'))).toBe(false);
  });

  it('非白名单 venue / 坏 ticker → not-covered，且一个请求都不发', async () => {
    const { calls, fetchJson } = stub();
    const provider = secDetailProvider();
    expect(await provider.announcements!(query({ venue: 'tencent' }), ports(fetchJson)))
      .toMatchObject({ ok: false, code: 'not-covered' });
    expect(await provider.announcements!(query({ ticker: 'AA PL' }), ports(fetchJson)))
      .toMatchObject({ ok: false, code: 'not-covered' });
    expect(calls).toHaveLength(0);
  });

  it('404 → not-covered；429 → rate-limited；5xx → upstream-error（可重试）', async () => {
    const missing = await secDetailProvider().announcements!(query(), ports(stub({ submissionsStatus: 404 }).fetchJson));
    expect(missing).toMatchObject({ ok: false, code: 'not-covered' });
    const limited = await secDetailProvider().announcements!(query(), ports(stub({ submissionsStatus: 429 }).fetchJson));
    expect(limited).toMatchObject({ ok: false, code: 'rate-limited', retryable: true });
    const broken = await secDetailProvider().announcements!(query(), ports(stub({ submissionsStatus: 503 }).fetchJson));
    expect(broken).toMatchObject({ ok: false, code: 'upstream-error', retryable: true });
  });

  it('ticker 表读失败 → upstream-error（失败不缓存，下次重试）', async () => {
    let attempts = 0;
    const fetchJson: DetailFetchJson = async (url) => {
      if (url.includes('company_tickers.json')) {
        attempts += 1;
        return attempts === 1 ? { status: 500, body: null } : { status: 200, body: TICKERS };
      }
      return { status: 200, body: submissionsBody() };
    };
    const provider = secDetailProvider();
    const first = await provider.announcements!(query(), ports(fetchJson));
    expect(first).toMatchObject({ ok: false, code: 'upstream-error' });
    const second = await provider.announcements!(query(), ports(fetchJson));
    expect(second.ok).toBe(true);
    expect(attempts).toBe(2);
  });

  it('列式数组变短 / 缺失 → upstream-error，不当空表', async () => {
    const truncated = {
      ...submissionsBody(),
      filings: { recent: { accessionNumber: ['a'], filingDate: [], form: ['10-K'] } },
    };
    expect(await secDetailProvider().announcements!(query(), ports(stub({ submissionsBody: truncated }).fetchJson)))
      .toMatchObject({ ok: false, code: 'upstream-error' });

    const missing = { ...submissionsBody(), filings: { files: [] } };
    expect(await secDetailProvider().announcements!(query(), ports(stub({ submissionsBody: missing }).fetchJson)))
      .toMatchObject({ ok: false, code: 'upstream-error' });
  });
});

describe('profile（公司概况）', () => {
  it('submissions 顶层字段折成一段 facts + 一句上市状态', async () => {
    const { fetchJson } = stub();
    const result = await secDetailProvider().profile!(query(), ports(fetchJson));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const doc = result.data as ProfileDocument;
    expect(doc.title).toBe('Apple Inc.');
    expect(doc.subtitle).toBe('AAPL · CIK 0000320193');
    expect(doc.updatedAt).toBe(Date.parse('2026-11-27T00:00:00Z'));

    const overview = doc.sections[0];
    expect(overview).toMatchObject({ id: 'sec:overview', title: '公司概况', kind: 'facts' });
    if (overview?.kind !== 'facts') return;
    const facts = Object.fromEntries(overview.facts.map((fact) => [fact.label, fact.value]));
    expect(facts).toEqual({
      CIK: '0000320193',
      交易代码: 'AAPL',
      交易所: 'Nasdaq',
      '行业（SIC）': 'Electronic Computers',
      申报人类别: 'Large accelerated filer',
      财年结束: '0925',
      注册州: 'CA',
    });

    expect(doc.sections[1]).toEqual({
      id: 'sec:listing',
      title: '上市信息',
      kind: 'text',
      text: 'Nasdaq 上市，交易代码 AAPL。',
    });
    expect(result.asOf).toBe(Date.parse('2026-11-27T00:00:00Z'));
  });

  it('英文界面给英文标题与句子', async () => {
    const result = await secDetailProvider().profile!(query({ locale: 'en' }), ports(stub().fetchJson));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const doc = result.data as ProfileDocument;
    expect(doc.sections[0]).toMatchObject({ title: 'Company overview' });
    expect(doc.sections[1]).toMatchObject({ title: 'Listing', text: 'Listed on Nasdaq as AAPL.' });
  });

  it('上市状态段可缺省（没有 tickers / exchanges 时不编一句）', async () => {
    const body = { ...submissionsBody(), tickers: [], exchanges: [] };
    const result = await secDetailProvider().profile!(query(), ports(stub({ submissionsBody: body }).fetchJson));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect((result.data as ProfileDocument).sections).toHaveLength(1);
  });

  it('404 → not-covered；缺 name → upstream-error；429 → rate-limited', async () => {
    expect(await secDetailProvider().profile!(query(), ports(stub({ submissionsStatus: 404 }).fetchJson)))
      .toMatchObject({ ok: false, code: 'not-covered' });
    const nameless = { ...submissionsBody(), name: '' };
    expect(await secDetailProvider().profile!(query(), ports(stub({ submissionsBody: nameless }).fetchJson)))
      .toMatchObject({ ok: false, code: 'upstream-error' });
    expect(await secDetailProvider().profile!(query(), ports(stub({ submissionsStatus: 429 }).fetchJson)))
      .toMatchObject({ ok: false, code: 'rate-limited', retryable: true });
  });

  it('未知 ticker → not-covered，不发 submissions', async () => {
    const { calls, fetchJson } = stub();
    expect(await secDetailProvider().profile!(query({ ticker: 'ZZZZ' }), ports(fetchJson)))
      .toMatchObject({ ok: false, code: 'not-covered' });
    expect(calls.some((call) => call.url.includes('submissions'))).toBe(false);
  });
});
