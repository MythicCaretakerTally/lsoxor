// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * CoinDesk 详情 provider:字段映射、别名过滤、limit 夹取与失败分类。
 *
 * 全部用固定 XML 夹具,不碰网络。两条判据:
 *
 *  · **失败是结果对象**:404/429/5xx/网络异常都折成 `DetailResult`,一个都不能
 *    抛到面板;
 *  · **0 条命中是 not-covered**:让核心继续回退到 Binance 公告 / The Block,而不是
 *    把空列表当成「这个源今天没新闻」。
 *
 * @module tests/detail
 */

import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { DetailFetchJson, DetailPorts, DetailQuery, NewsItem } from 'dsh-invest';
import { coindeskDetailProvider } from '../src/host/detail.ts';
import { DETAIL_LABEL, DETAIL_PRIORITY, FEED_URL, VENUE_ID } from '../src/shared/descriptor.ts';

const XML = readFileSync(new URL('./fixtures/coindesk-rss.xml', import.meta.url), 'utf8');
const NOW = Date.parse('2026-11-06T12:00:00Z');

/** 一个只回固定状态/体的出站面。 */
function httpOf(body: unknown, status = 200) {
  const calls: Array<{ url: string; init?: { headers?: Record<string, string> } }> = [];
  const fetchJson = (async (url: string, init?: { headers?: Record<string, string> }) => {
    calls.push({ url, ...(init === undefined ? {} : { init }) });
    return { status, body };
  }) as DetailFetchJson;
  return { fetchJson, calls };
}

/** 端口:固定 now,诊断吞掉。 */
function ports(fetchJson: DetailFetchJson): DetailPorts {
  return { fetchJson, now: () => NOW, warn: () => {} };
}

/** 默认 provider(真实端点)。 */
function provider() {
  return coindeskDetailProvider();
}

/** 一次 news 读取。 */
async function read(
  ticker: string,
  options: { body?: unknown; status?: number; query?: Partial<DetailQuery> } = {},
) {
  const { fetchJson, calls } = httpOf(
    'body' in options ? options.body : XML,
    options.status ?? 200,
  );
  const result = await provider().news!(
    { venue: 'binance', ticker, locale: 'zh', ...options.query },
    ports(fetchJson),
  );
  return { result, calls };
}

/** 取第一条(没有时给出可读失败而不是 undefined 访问)。 */
function firstOf(items: readonly NewsItem[]): NewsItem {
  const [first] = items;
  if (first === undefined) throw new Error('expected at least one news item');
  return first;
}

describe('provider 形状', () => {
  test('id / label / priority,只提供 news', () => {
    const detail = provider();
    // 核心把 manifest 的 detail 切面按 section 投影成 `<venue>:<section>`；这里是直连 provider 的 id。
    expect(detail.id).toBe(`${VENUE_ID}:detail`);
    expect(detail.id).toBe('coindesk:detail');
    expect(detail.label).toEqual(DETAIL_LABEL);
    expect(detail.label).toEqual({ zh: 'CoinDesk', en: 'CoinDesk' });
    expect(detail.priority).toBe(DETAIL_PRIORITY);
    expect(detail.priority).toBe(40);
    expect(typeof detail.news).toBe('function');
    expect(detail.profile).toBeUndefined();
  });
});

describe('accepts', () => {
  test('加密 venue 上的三种交易对写法都认', () => {
    const detail = provider();
    for (const ticker of ['BTCUSDT', 'BTC/USDT', 'BTC/USDT:USDT', 'BINANCE:BTCUSDT', 'BINANCE:BTCUSDT']) {
      expect(detail.accepts({ venue: 'binance', ticker }), ticker).toBe(true);
    }
    expect(detail.accepts({ venue: 'gate', ticker: 'BTC/USDT' })).toBe(true);
    expect(detail.accepts({ venue: 'kucoin', ticker: 'ETHUSDT' })).toBe(true);
  });

  test('A 股 / 美股 / 港股与非加密 venue 不认', () => {
    const detail = provider();
    expect(detail.accepts({ venue: 'binance', ticker: '600519' })).toBe(false);
    expect(detail.accepts({ venue: 'binance', ticker: '000001' })).toBe(false);
    expect(detail.accepts({ venue: 'binance', ticker: 'AAPL' })).toBe(false);
    expect(detail.accepts({ venue: 'binance', ticker: '700.HK' })).toBe(false);
    expect(detail.accepts({ venue: 'tencent', ticker: '600519' })).toBe(false);
    expect(detail.accepts({ venue: 'tencent', ticker: 'BTCUSDT' })).toBe(false);
    expect(detail.accepts({ venue: 'fmp', ticker: 'AAPL' })).toBe(false);
    expect(detail.accepts({ venue: 'longbridge', ticker: '700.HK' })).toBe(false);
    expect(detail.accepts({ venue: 'binance', ticker: '' })).toBe(false);
  });
});

describe('news', () => {
  test('命中 BTC:标题/链接/时间/摘要/来源/kind,URL 是不带结尾斜杠的 RSS 端点', async () => {
    const { result, calls } = await read('BTCUSDT');
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.asOf).toBe(Date.parse('2026-11-06T02:00:00Z'));
    expect(result.data.items).toHaveLength(1);
    expect(result.data.nextCursor).toBeUndefined();
    expect(firstOf(result.data.items)).toEqual({
      id: 'coindesk-btc-1',
      title: 'Bitcoin Tops $80K as ETF Inflows Surge',
      summary: 'Bitcoin & ether rallied as spot ETF inflows surged to a record.',
      source: 'CoinDesk',
      publishedAt: Date.parse('2026-11-06T02:00:00Z'),
      url: 'https://www.coindesk.com/markets/2026/11/06/bitcoin-tops-80k',
      kind: 'news',
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(FEED_URL);
    expect(calls[0]?.url).toBe('https://www.coindesk.com/arc/outboundfeeds/rss');
    expect(calls[0]?.url.endsWith('/')).toBe(false);
    expect(calls[0]?.init?.headers?.['user-agent']).toContain('coindesk');
  });

  test('三种写法返回同一条;别名 ETH / SOL 都能命中', async () => {
    const bare = await read('BTCUSDT');
    const slash = await read('BTC/USDT');
    const prefixed = await read('BINANCE:BTCUSDT');
    expect(bare.result).toEqual(slash.result);
    expect(bare.result).toEqual(prefixed.result);

    const eth = await read('ETHUSDT');
    expect(eth.result.ok).toBe(true);
    if (eth.result.ok) {
      expect(firstOf(eth.result.data.items).title).toBe("Ethereum's Next Upgrade Clears Final Hurdle");
      expect(firstOf(eth.result.data.items).summary).toContain('—');
    }

    const sol = await read('SOLUSDT');
    expect(sol.result.ok).toBe(true);
    if (sol.result.ok) {
      expect(firstOf(sol.result.data.items).title).toContain('Solana');
    }
  });

  test('没有 guid 时 id 退到链接;没有链接/guid/日期时 id 用时间+标题、asOf 用 now', async () => {
    const doge = await read('DOGEUSDT');
    expect(doge.result.ok).toBe(true);
    if (!doge.result.ok) return;
    expect(firstOf(doge.result.data.items).id).toBe('https://www.coindesk.com/markets/2026/11/04/dogecoin-surges');
    expect(firstOf(doge.result.data.items).summary?.length).toBe(200);

    const link = await read('LINKUSDT');
    expect(link.result.ok).toBe(true);
    if (!link.result.ok) return;
    expect(link.result.asOf).toBe(NOW);
    const item = firstOf(link.result.data.items);
    expect(item.id).toBe(`${NOW}:Chainlink Oracles Expand to New Chains`);
    expect(item.url).toBeUndefined();
  });

  test('只接受 http(s):javascript: 链接被省略,条目仍然保留', async () => {
    const xrp = await read('XRPUSDT');
    expect(xrp.result.ok).toBe(true);
    if (!xrp.result.ok) return;
    const item = firstOf(xrp.result.data.items);
    expect(item.id).toBe('coindesk-xrp-1');
    expect(item.url).toBeUndefined();
    expect(item.title).toBe('XRP Ruling Sets Precedent');
  });

  test('0 条命中 / 空 feed 都是 not-covered(让服务回退)', async () => {
    const unmatched = await read('ADAUSDT');
    expect(unmatched.result.ok).toBe(false);
    if (!unmatched.result.ok) {
      expect(unmatched.result.code).toBe('not-covered');
      expect(unmatched.result.message).toContain('ADA');
      expect(unmatched.result.retryable).toBeUndefined();
    }

    const empty = await read('BTCUSDT', {
      body: '<?xml version="1.0"?><rss version="2.0"><channel><title>x</title></channel></rss>',
    });
    expect(empty.result.ok).toBe(false);
    if (!empty.result.ok) {
      expect(empty.result.code).toBe('not-covered');
      expect(empty.result.message).toContain('BTC');
    }
  });

  test('非 RSS / 非字符串响应是 upstream-error', async () => {
    const html = await read('BTCUSDT', { body: '<html><body>gateway error</body></html>' });
    expect(html.result.ok).toBe(false);
    if (!html.result.ok) {
      expect(html.result.code).toBe('upstream-error');
      expect(html.result.retryable).toBe(true);
    }

    for (const body of [undefined, { ok: true }, 42]) {
      const result = await read('BTCUSDT', { body });
      expect(result.result.ok).toBe(false);
      if (!result.result.ok) {
        expect(result.result.code).toBe('upstream-error');
        expect(result.result.retryable).toBe(true);
      }
    }
  });

  test('limit 夹在 1–50;cursor 忽略;结果按 pubDate 倒序', async () => {
    const items = [
      ['Bitcoin headline one', 'Sun, 01 Nov 2026 00:00:00 +0000'],
      ['Bitcoin headline two', 'Thu, 05 Nov 2026 00:00:00 +0000'],
      ['Bitcoin headline three', 'Tue, 03 Nov 2026 00:00:00 +0000'],
    ] as const;
    const multi = `<rss version="2.0"><channel>${items.map(([title, date], index) => `
      <item>
        <title>${title}</title>
        <link>https://example.com/${index + 1}</link>
        <guid>n${index + 1}</guid>
        <pubDate>${date}</pubDate>
      </item>`).join('')}</channel></rss>`;

    const two = await read('BTCUSDT', { body: multi, query: { limit: 2 } });
    expect(two.result.ok).toBe(true);
    if (two.result.ok) {
      expect(two.result.data.items.map((one) => one.id)).toEqual(['n2', 'n3']);
      expect(two.result.asOf).toBe(Date.parse('2026-11-05T00:00:00Z'));
    }

    const zero = await read('BTCUSDT', { body: multi, query: { limit: 0 } });
    expect(zero.result.ok).toBe(true);
    if (zero.result.ok) expect(zero.result.data.items).toHaveLength(1);

    const huge = await read('BTCUSDT', { body: multi, query: { limit: 999 } });
    expect(huge.result.ok).toBe(true);
    if (huge.result.ok) expect(huge.result.data.items).toHaveLength(3);

    const many = `<rss version="2.0"><channel>${Array.from({ length: 60 }, (_, index) => `
      <item>
        <title>Bitcoin item ${index}</title>
        <guid>m${index}</guid>
        <pubDate>Thu, 06 Nov 2026 00:00:00 +0000</pubDate>
      </item>`).join('')}</channel></rss>`;
    const clamped = await read('BTCUSDT', { body: many, query: { limit: 999 } });
    expect(clamped.result.ok).toBe(true);
    if (clamped.result.ok) expect(clamped.result.data.items).toHaveLength(50);

    const negative = await read('BTCUSDT', { body: multi, query: { limit: -5 } });
    expect(negative.result.ok).toBe(true);
    if (negative.result.ok) expect(negative.result.data.items).toHaveLength(1);

    const withCursor = await read('BTCUSDT', { body: multi, query: { limit: 2, cursor: 'page-2' } });
    expect(withCursor.result).toEqual(two.result);
    if (withCursor.result.ok) expect(withCursor.result.data.nextCursor).toBeUndefined();
  });

  test('所有条目都没有 pubDate 时 asOf = now', async () => {
    const undated = '<rss version="2.0"><channel><item><title>Bitcoin without a date</title><link>https://example.com/x</link></item></channel></rss>';
    const result = await read('BTCUSDT', { body: undated });
    expect(result.result.ok).toBe(true);
    if (result.result.ok) expect(result.result.asOf).toBe(NOW);
  });
});

describe('失败分类', () => {
  test('404 → not-covered;429 → rate-limited;5xx/其它 → upstream-error', async () => {
    const missing = await read('BTCUSDT', { status: 404 });
    expect(missing.result.ok).toBe(false);
    if (!missing.result.ok) {
      expect(missing.result.code).toBe('not-covered');
      expect(missing.result.retryable).toBeUndefined();
    }

    const limited = await read('BTCUSDT', { status: 429 });
    expect(limited.result.ok).toBe(false);
    if (!limited.result.ok) {
      expect(limited.result.code).toBe('rate-limited');
      expect(limited.result.retryable).toBe(true);
    }

    for (const status of [500, 502, 503]) {
      const broken = await read('BTCUSDT', { status });
      expect(broken.result.ok).toBe(false);
      if (!broken.result.ok) {
        expect(broken.result.code).toBe('upstream-error');
        expect(broken.result.retryable).toBe(true);
        expect(broken.result.message).toContain(String(status));
      }
    }

    const forbidden = await read('BTCUSDT', { status: 403 });
    expect(forbidden.result.ok).toBe(false);
    if (!forbidden.result.ok) expect(forbidden.result.code).toBe('upstream-error');
  });

  test('网络异常折成可重试的 upstream-error,不抛', async () => {
    const fetchJson = (async () => {
      throw new Error('socket hang up');
    }) as DetailFetchJson;
    const result = await provider().news!(
      { venue: 'binance', ticker: 'BTCUSDT', locale: 'zh' },
      ports(fetchJson),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('upstream-error');
    expect(result.retryable).toBe(true);
    expect(result.message).toContain('socket hang up');
  });

  test('直接喂一个非加密 ticker 也不抛,折成 not-covered', async () => {
    const { fetchJson } = httpOf(XML);
    const result = await provider().news!(
      { venue: 'tencent', ticker: '600519', locale: 'zh' },
      ports(fetchJson),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('not-covered');
  });

  test('错误说明按 locale 切换', async () => {
    const zh = await read('ADAUSDT', { query: { locale: 'zh' } });
    const en = await read('ADAUSDT', { query: { locale: 'en' } });
    expect(zh.result.ok).toBe(false);
    expect(en.result.ok).toBe(false);
    if (zh.result.ok || en.result.ok) return;
    expect(zh.result.message).not.toBe(en.result.message);
    expect(en.result.message).toContain('CoinDesk');
  });
});
