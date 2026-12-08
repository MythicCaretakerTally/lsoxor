// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * RSS 解析:CDATA、实体、HTML 去标签、空/坏文档。
 *
 * 全部用固定 XML,不碰网络。The Block 的真实响应是 WordPress 风格 RSS 2.0:
 * 标题/描述在 CDATA 里,偶尔混 HTML 与实体 —— 这几条正是最容易把「看起来能显示」
 * 变成「标题里带 <p>」的地方。
 *
 * @module tests/parse
 */

import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { decodeEntities, parseRssItems, plainText } from '../src/host/rss.ts';

const FIXTURE = readFileSync(new URL('./fixtures/theblock-rss.xml', import.meta.url), 'utf8');

describe('parseRssItems', () => {
  test('读出全部 item 的五个字段(CDATA 已拆壳)', () => {
    const items = parseRssItems(FIXTURE);
    expect(items).toBeDefined();
    if (items === undefined) return;

    // 7 条里有 1 条空标题;解析层不丢,过滤交给 provider。
    expect(items).toHaveLength(7);
    const [first] = items;
    expect(first?.title).toBe('Bitcoin ETF inflows hit a record as BTC tops $100,000');
    expect(first?.link).toBe('https://www.theblock.co/news/markets/2026-11-05-bitcoin-etf-inflows-record');
    expect(first?.guid).toBe('btc-etf-inflows-record');
    expect(first?.pubDate).toBe('Thu, 05 Nov 2026 10:00:00 +0000');
    expect(first?.description).toContain('Spot Bitcoin ETFs drew record inflows');
    expect(first?.title).not.toContain('<![CDATA[');
  });

  test('CDATA 里的 HTML 被去掉,script 内容不混进摘要', () => {
    const [first] = parseRssItems(FIXTURE) ?? [];
    expect(first?.description).not.toContain('<p>');
    expect(first?.description).not.toContain('<strong>');
    expect(first?.description).not.toContain('window.bad');
    expect(first?.description).toContain('&');
  });

  test('命名实体与数字实体都解码(含 &#8217; / &hellip; / &nbsp;)', () => {
    const items = parseRssItems(FIXTURE) ?? [];
    const ethereum = items.find((one) => one.title.includes('Ethereum'));
    expect(ethereum?.title).toBe('Ethereum developers set date for next upgrade & testnet');
    expect(ethereum?.description).toContain('Ethereum’s core developers');
    expect(ethereum?.description).toContain('…');
    // &nbsp; 解成空格,再折叠成单个空格。
    expect(ethereum?.description).toContain('testnet deployment');
    expect(ethereum?.description).not.toContain('&nbsp;');

    const apple = items.find((one) => one.title.includes('Apple'));
    expect(apple?.title).toBe('Apple’s services revenue beats expectations');
  });

  test('数字实体与未知实体:能解的解开,不认识的保留原文', () => {
    expect(decodeEntities('A &#38; B &#x26; C &amp; D')).toBe('A & B & C & D');
    expect(decodeEntities('&amp;lt;')).toBe('&lt;');
    expect(decodeEntities('&notARealEntity;')).toBe('&notARealEntity;');
    // 超范围码点不猜,保留原文。
    expect(decodeEntities('&#x110000;')).toBe('&#x110000;');
  });

  test('Atom 风格的 <link href> 也能取到', () => {
    const items = parseRssItems(
      '<rss><channel><item><title>Bitcoin</title><link href="https://example.com/a"/></item></channel></rss>',
    );
    expect(items?.[0]?.link).toBe('https://example.com/a');
  });

  test('空频道是合法的 []，不是「解析失败」', () => {
    expect(parseRssItems('<rss><channel><title>The Block</title></channel></rss>')).toEqual([]);
  });

  test('空串 / 非 RSS / 非字符串都是 undefined', () => {
    expect(parseRssItems('')).toBeUndefined();
    expect(parseRssItems('   ')).toBeUndefined();
    expect(parseRssItems('<html><body>not a feed</body></html>')).toBeUndefined();
    expect(parseRssItems(undefined as unknown as string)).toBeUndefined();
  });
});

describe('plainText', () => {
  test('标签换空格,避免单词粘连;折叠空白', () => {
    expect(plainText('<p>Bitcoin<b>hits</b>\n$100k</p>')).toBe('Bitcoin hits $100k');
  });

  test('style/script 整段丢弃', () => {
    expect(plainText('<style>p{color:red}</style><p>Hello</p><script>alert(1)</script>')).toBe('Hello');
  });

  test('CDATA 壳只拆一次', () => {
    expect(plainText('<![CDATA[<p>Hello &amp; goodbye</p>]]>')).toBe('Hello & goodbye');
  });
});
