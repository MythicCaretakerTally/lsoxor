// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * FMP 详情 provider:profile / news 的字段映射、失败分类与凭据处理。
 *
 * 全部用固定 JSON 夹具,不碰网络。两条判据:
 *
 *  · **Key 只在请求头**:泄漏进 URL 就等于泄漏进代理日志/错误消息,所以每条成功
 *    用例都断言 URL 里没有 Key;
 *  · **失败是结果对象**:缺 Key 折成 `unavailable`(指路凭据缝),429/5xx 折成可重试
 *    的 `rate-limited` / `upstream-error`,一个都不能抛到面板。
 *
 * @module tests/detail
 */

import { describe, expect, test, vi } from 'vitest';
import type { DetailFetchJson, DetailPorts } from 'dsh-invest';
import { createFmpAuth } from '../src/host/auth.ts';
import { fmpDetailProvider } from '../src/host/detail.ts';
import newsFixture from './fixtures/news-aapl.json';
import profileFixture from './fixtures/profile-aapl.json';

const NOW = Date.parse('2026-11-05T12:00:00Z');
const KEY = 'sk-test-should-never-leak';

/** 只给这一份夹具的端口。 */
function ports(fetchJson: DetailFetchJson): DetailPorts {
  return { fetchJson, now: () => NOW, warn: () => {} };
}

/** 用固定环境变量造凭据解析器(与宿主的启动环境同一条路径)。 */
function authWith(environment: Record<string, string>) {
  return createFmpAuth({
    options: () => ({ credentialRef: 'FMP_API_KEY' }),
    environment: () => environment,
  });
}

/** 造 provider;缺省环境里有 Key。 */
function provider(environment: Record<string, string> = { FMP_API_KEY: KEY }) {
  return fmpDetailProvider({ auth: authWith(environment) });
}

/** 一个只回固定状态/体的出站面。 */
function httpOf(status: number, body: unknown) {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetchJson = (async (url: string, init?: { headers?: Record<string, string> }) => {
    calls.push({ url, headers: init?.headers ?? {} });
    return { status, body };
  }) as DetailFetchJson;
  return { fetchJson, calls };
}

const QUERY = { venue: 'fmp', ticker: 'AAPL', locale: 'zh' } as const;

describe('accepts', () => {
  test('只认 fmp venue 下的美股代码', () => {
    const detail = provider();
    expect(detail.accepts({ venue: 'fmp', ticker: 'AAPL' })).toBe(true);
    expect(detail.accepts({ venue: 'fmp', ticker: 'aapl' })).toBe(true);
    expect(detail.accepts({ venue: 'fmp', ticker: 'BRK.B' })).toBe(true);
    expect(detail.accepts({ venue: 'fmp', ticker: '000001.SZ' })).toBe(true);
  });

  test('别的 venue 与带分隔符的写法都不认', () => {
    const detail = provider();
    expect(detail.accepts({ venue: 'tencent', ticker: 'AAPL' })).toBe(false);
    expect(detail.accepts({ venue: 'fmp', ticker: 'BTC/USDT' })).toBe(false);
    expect(detail.accepts({ venue: 'fmp', ticker: ':AAPL' })).toBe(false);
    expect(detail.accepts({ venue: 'fmp', ticker: '' })).toBe(false);
  });

  test('提供 news 与 profile,不提供 depth', () => {
    const detail = provider();
    expect(detail.id).toBe('fmp:stock');
    expect(typeof detail.news).toBe('function');
    expect(typeof detail.profile).toBe('function');
  });
});

describe('凭据', () => {
  test('缺 Key:profile 与 news 都是 unavailable,不打上游', async () => {
    const fetchJson = vi.fn() as unknown as DetailFetchJson;
    const detail = provider({});
    const port = ports(fetchJson);

    for (const result of [
      await detail.profile!(QUERY, port),
      await detail.news!(QUERY, port),
    ]) {
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.code).toBe('unavailable');
      expect(result.message).toContain('API Key');
      expect(result.message).toContain('FMP_API_KEY');
      expect(result.retryable).toBe(true);
    }
    expect(fetchJson).not.toHaveBeenCalled();
  });
});

describe('profile', () => {
  test('公司名/行业/CEO/官网/描述/上市日/市值,Key 只在请求头', async () => {
    const { fetchJson, calls } = httpOf(200, profileFixture);
    const result = await provider().profile!(QUERY, ports(fetchJson));
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.asOf).toBe(NOW);
    expect(result.data.title).toBe('Apple Inc.');
    expect(result.data.subtitle).toContain('AAPL');
    expect(result.data.subtitle).toContain('NASDAQ');
    expect(result.data.updatedAt).toBe(NOW);

    const company = result.data.sections.find((section) => section.id === 'company');
    expect(company?.kind).toBe('facts');
    const facts = company?.kind === 'facts' ? company.facts : [];
    const fact = (label: string) => facts.find((one) => one.label === label)?.value;
    expect(fact('行业')).toBe('Consumer Electronics');
    expect(fact('板块')).toBe('Technology');
    expect(fact('CEO')).toBe('Timothy D. Cook');
    expect(fact('官网')).toBe('https://www.apple.com');
    expect(fact('上市日期')).toBe('1980-12-12');
    expect(fact('市值')).toBe('3.90T USD');
    expect(fact('员工人数')).toBe('164,000');
    expect(fact('交易所')).toBe('NASDAQ Global Select');

    const description = result.data.sections.find((section) => section.id === 'description');
    expect(description?.kind).toBe('text');
    if (description?.kind === 'text') {
      expect(description.text).toContain('designs, manufactures');
    }

    const [request] = calls;
    expect(request?.url).toBe('https://financialmodelingprep.com/stable/profile?symbol=AAPL');
    expect(request?.headers['apikey']).toBe(KEY);
    expect(request?.url).not.toContain(KEY);
  });

  test('缺字段只跳过,不把 null 写成 0', async () => {
    const sparse = [{ symbol: 'AAPL', companyName: 'Apple Inc.', ceo: null, marketCap: null }];
    const result = await provider().profile!(QUERY, ports(httpOf(200, sparse).fetchJson));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const company = result.data.sections.find((section) => section.id === 'company');
    const facts = company?.kind === 'facts' ? company.facts : [];
    expect(facts.map((one) => one.label)).not.toContain('市值');
    expect(facts.map((one) => one.label)).not.toContain('CEO');
  });

  test('空数组(代码存在但 FMP 不认)是 not-covered', async () => {
    const result = await provider().profile!(QUERY, ports(httpOf(200, []).fetchJson));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('not-covered');
  });

  test('404 → not-covered;402 → not-covered 且说明订阅', async () => {
    const missing = await provider().profile!(QUERY, ports(httpOf(404, {}).fetchJson));
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.code).toBe('not-covered');

    const paid = await provider().profile!(QUERY, ports(httpOf(402, {}).fetchJson));
    expect(paid.ok).toBe(false);
    if (paid.ok) return;
    expect(paid.code).toBe('not-covered');
    expect(paid.message).toContain('订阅');
  });

  test('401 → unavailable(Key 无效),429 → rate-limited,5xx → upstream-error', async () => {
    const unauthorized = await provider().profile!(QUERY, ports(httpOf(401, {}).fetchJson));
    expect(unauthorized.ok).toBe(false);
    if (!unauthorized.ok) {
      expect(unauthorized.code).toBe('unavailable');
      expect(unauthorized.message).toContain('401');
    }

    const limited = await provider().profile!(QUERY, ports(httpOf(429, {}).fetchJson));
    expect(limited.ok).toBe(false);
    if (!limited.ok) {
      expect(limited.code).toBe('rate-limited');
      expect(limited.retryable).toBe(true);
    }

    const broken = await provider().profile!(QUERY, ports(httpOf(503, {}).fetchJson));
    expect(broken.ok).toBe(false);
    if (!broken.ok) {
      expect(broken.code).toBe('upstream-error');
      expect(broken.retryable).toBe(true);
      expect(broken.message).toContain('503');
    }
  });

  test('网络异常折成可重试的 upstream-error,消息里没有 Key', async () => {
    const fetchJson = (async () => { throw new Error('fetch failed: socket hang up'); }) as DetailFetchJson;
    const result = await provider().profile!(QUERY, ports(fetchJson));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('upstream-error');
    expect(result.retryable).toBe(true);
    expect(result.message).not.toContain(KEY);
  });
});

describe('news', () => {
  test('标题/来源/时间/URL,只留 http(s),Key 只在请求头', async () => {
    const { fetchJson, calls } = httpOf(200, newsFixture);
    const result = await provider().news!({ ...QUERY, limit: 2 }, ports(fetchJson));
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.items).toHaveLength(2);
    expect(result.data.items[0]).toMatchObject({
      title: 'Apple suppliers point to a stronger holiday quarter',
      source: 'Reuters',
      url: 'https://www.reuters.com/technology/apple-suppliers-holiday-quarter/',
      kind: 'news',
    });
    expect(result.data.items[0]?.publishedAt).toBe(Date.parse('2026-11-05T09:30:00Z'));
    expect(result.data.items[1]?.publishedAt).toBe(Date.parse('2026-11-04T21:05:12Z'));
    expect(result.data.items[0]?.summary).toContain('Supply-chain');
    // 满一页才给下一页游标。
    expect(result.data.nextCursor).toBe('1');
    expect(result.asOf).toBe(Date.parse('2026-11-05T09:30:00Z'));

    const [request] = calls;
    expect(request?.url).toBe(
      'https://financialmodelingprep.com/stable/news/stock?symbols=AAPL&page=0&limit=2',
    );
    expect(request?.headers['apikey']).toBe(KEY);
    expect(request?.url).not.toContain(KEY);
  });

  test('非 http(s) 的 url 丢掉;没标题的行跳过;id 稳定', async () => {
    const rows = [
      { ...newsFixture[0], url: 'javascript:alert(1)' },
      { ...newsFixture[1], url: undefined },
      { ...newsFixture[1], title: '   ' },
    ];
    const first = await provider().news!(QUERY, ports(httpOf(200, rows).fetchJson));
    const second = await provider().news!(QUERY, ports(httpOf(200, rows).fetchJson));
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.data.items).toHaveLength(2);
    expect(first.data.items[0]?.url).toBeUndefined();
    expect(first.data.items[1]?.url).toBeUndefined();
    expect(first.data.items.map((one) => one.id)).toEqual(second.data.items.map((one) => one.id));
    // 不足一页:没有下一页游标。
    expect(first.data.nextCursor).toBeUndefined();
  });

  test('cursor 当页码透传;没有 cursor 时从第 0 页开始,limit 缺省 20', async () => {
    const second = httpOf(200, []);
    const result = await provider().news!({ ...QUERY, cursor: '3', limit: 5 }, ports(second.fetchJson));
    expect(result.ok).toBe(true);
    expect(second.calls[0]?.url).toContain('page=3');
    expect(second.calls[0]?.url).toContain('limit=5');

    const firstPage = httpOf(200, []);
    await provider().news!(QUERY, ports(firstPage.fetchJson));
    expect(firstPage.calls[0]?.url).toContain('page=0');
    expect(firstPage.calls[0]?.url).toContain('limit=20');
  });

  test('空列表是 ok:true 空 items(不是 error),asOf 退回 now', async () => {
    const result = await provider().news!(QUERY, ports(httpOf(200, []).fetchJson));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.items).toEqual([]);
    expect(result.data.nextCursor).toBeUndefined();
    expect(result.asOf).toBe(NOW);
  });

  test('响应不是数组 → upstream-error;429/5xx 可重试', async () => {
    const unrecognized = await provider().news!(QUERY, ports(httpOf(200, { nope: true }).fetchJson));
    expect(unrecognized.ok).toBe(false);
    if (!unrecognized.ok) {
      expect(unrecognized.code).toBe('upstream-error');
      expect(unrecognized.retryable).toBe(true);
    }

    const limited = await provider().news!(QUERY, ports(httpOf(429, []).fetchJson));
    expect(limited.ok).toBe(false);
    if (!limited.ok) expect(limited.code).toBe('rate-limited');

    const broken = await provider().news!(QUERY, ports(httpOf(500, []).fetchJson));
    expect(broken.ok).toBe(false);
    if (!broken.ok) expect(broken.code).toBe('upstream-error');
  });
});
