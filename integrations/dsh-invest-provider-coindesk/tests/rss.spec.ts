// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * RSS 解析器:CDATA / 实体 / HTML 清理 / 缺失字段。
 *
 * 全部用固定 fixture,不碰网络。
 *
 * @module tests/rss
 */

import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { decodeEntities, parseRssFeed, plainText } from '../src/host/rss.ts';

const XML = readFileSync(new URL('./fixtures/coindesk-rss.xml', import.meta.url), 'utf8');
const NOW = Date.parse('2026-11-06T12:00:00Z');

/** 取一条;找不到时让断言失败而不是抛 TypeError。 */
function itemByTitle(prefix: string) {
  const parsed = parseRssFeed(XML, NOW);
  expect(parsed).toBeDefined();
  const found = parsed?.items.find((one) => one.title.startsWith(prefix));
  expect(found).toBeDefined();
  return found!;
}

describe('parseRssFeed', () => {
  test('标题(CDATA)、链接、guid、pubDate、摘要与 HTML 清理', () => {
    const parsed = parseRssFeed(XML, NOW);
    expect(parsed).toBeDefined();
    // 空标题的条目被丢掉;fixture 里 8 条 item,有效 7 条。
    expect(parsed?.items).toHaveLength(7);

    const bitcoin = itemByTitle('Bitcoin Tops');
    expect(bitcoin).toMatchObject({
      title: 'Bitcoin Tops $80K as ETF Inflows Surge',
      link: 'https://www.coindesk.com/markets/2026/11/06/bitcoin-tops-80k',
      guid: 'coindesk-btc-1',
      publishedAt: Date.parse('2026-11-06T02:00:00Z'),
    });
    expect(bitcoin.summary).toBe('Bitcoin & ether rallied as spot ETF inflows surged to a record.');
    expect(bitcoin.summary).not.toContain('<p>');
    expect(bitcoin.summary).not.toContain('<strong>');
  });

  test('非 CDATA 标题里的数字实体与文本里的命名实体', () => {
    const ethereum = itemByTitle('Ethereum');
    expect(ethereum.title).toBe("Ethereum's Next Upgrade Clears Final Hurdle");
    expect(ethereum.summary).toContain('—');
    expect(ethereum.summary).not.toContain('&mdash;');

    const fed = itemByTitle('What the Fed');
    expect(fed.title).toBe('What the Fed Means for Crypto & Markets');
  });

  test('深度嵌套的 HTML 被压成一行纯文本', () => {
    const solana = itemByTitle('Solana');
    expect(solana.summary).toBe('SOL & memecoins led the market higher.');
  });

  test('摘要截到 200 字', () => {
    const doge = itemByTitle('Dogecoin');
    expect(doge.summary?.length).toBe(200);
    expect(doge.summary?.startsWith('Dogecoin climbed')).toBe(true);
  });

  test('缺 guid/链接/pubDate:保留条目,时间用 now', () => {
    const chainlink = itemByTitle('Chainlink');
    expect(chainlink.guid).toBeUndefined();
    expect(chainlink.link).toBeUndefined();
    expect(chainlink.publishedAt).toBe(NOW);
  });

  test('javascript: 链接在解析层原样保留(过滤是 provider 的事)', () => {
    expect(itemByTitle('XRP').link).toBe('javascript:alert(1)');
  });

  test('空标题的条目被丢掉', () => {
    const parsed = parseRssFeed(XML, NOW);
    expect(parsed?.items.map((one) => one.title)).not.toContain('');
    expect(parsed?.items.some((one) => one.title.includes('must be dropped'))).toBe(false);
  });

  test('空 feed 是合法的空数组,不是未识别', () => {
    const parsed = parseRssFeed(
      '<?xml version="1.0"?><rss version="2.0"><channel><title>x</title></channel></rss>',
      NOW,
    );
    expect(parsed?.items).toEqual([]);
    expect(parsed?.latest).toBeUndefined();
  });

  test('非 RSS 响应是 undefined(JSON / 纯文本 / HTML)', () => {
    expect(parseRssFeed('', NOW)).toBeUndefined();
    expect(parseRssFeed('   ', NOW)).toBeUndefined();
    expect(parseRssFeed('{"ok":true}', NOW)).toBeUndefined();
    expect(parseRssFeed('<html><body>gateway error</body></html>', NOW)).toBeUndefined();
  });
});

describe('纯文本工具', () => {
  test('解命名实体、数字实体与未知实体', () => {
    expect(decodeEntities('&amp; &lt; &gt; &quot; &apos; &nbsp; &mdash;')).toBe('& < > " \'   —');
    expect(decodeEntities('&#39; &#x27; &#x1F600;')).toBe("' ' 😀");
    expect(decodeEntities('&unknown;')).toBe('&unknown;');
    expect(decodeEntities('&#0;')).toBe('&#0;');
  });

  test('去 script/style、去标签、压空白', () => {
    expect(plainText('<p>A</p><script>alert(1)</script><p>B</p>')).toBe('A B');
    expect(plainText('<![CDATA[<p>Hello &amp; <b>world</b></p>]]>')).toBe('Hello & world');
    expect(plainText('  a\n\n b  ')).toBe('a b');
  });
});
