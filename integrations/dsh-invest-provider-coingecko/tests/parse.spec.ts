/**
 * CoinGecko 响应的字段映射:搜索、资料、以及面板文档的四段。
 *
 * 全部用固定 JSON 夹具,不碰网络;断言的是**面板最终看到的值**,不是上游字段名
 * 的搬运。缺描述/缺链接/缺行情是正常情况,不能变成空 section 或伪造的 0。
 *
 * @module tests/parse
 */

import { describe, expect, test } from 'vitest';
import {
  documentOf,
  findCoin,
  parseCoin,
  parseSearch,
  stripHtml,
} from '../src/host/parse.ts';
import coinBitcoin from './fixtures/coin-bitcoin.json';
import coinShib from './fixtures/coin-shib.json';
import searchBitcoin from './fixtures/search-bitcoin.json';

const NOW = Date.parse('2026-11-05T12:00:00Z');

/** 从文档里按 section id 取一段。 */
function sectionOf(document: ReturnType<typeof documentOf>, id: string) {
  return document.sections.find((section) => section.id === id);
}

/** 从 facts 段里按 label 取值。 */
function factOf(document: ReturnType<typeof documentOf>, sectionId: string, label: string): string | undefined {
  const section = sectionOf(document, sectionId);
  if (section?.kind !== 'facts') return undefined;
  return section.facts.find((one) => one.label === label)?.value;
}

describe('stripHtml', () => {
  test('去标签、解常见实体、折叠空白', () => {
    expect(stripHtml('a <b>bold</b> &amp; <a href="x">link</a><br />next')).toBe('a bold & link next');
    expect(stripHtml('&lt;script&gt;alert(1)&lt;/script&gt;')).toBe('<script>alert(1)</script>');
    expect(stripHtml('  <p>one</p>\n\n<p>two</p>  ')).toBe('one two');
  });
});

describe('parseSearch', () => {
  test('只保留有 id/symbol/name 的行', () => {
    const hits = parseSearch({
      coins: [
        { id: 'bitcoin', symbol: 'btc', name: 'Bitcoin', market_cap_rank: 1 },
        { id: 'missing-name', symbol: 'x' },
        { symbol: 'nope', name: 'No id' },
        'not-an-object',
      ],
    });
    expect(hits).toEqual([
      { id: 'bitcoin', symbol: 'btc', name: 'Bitcoin', marketCapRank: 1 },
    ]);
  });

  test('空结果与坏响应是两件事', () => {
    expect(parseSearch({ coins: [] })).toEqual([]);
    expect(parseSearch({ exchanges: [] })).toBeUndefined();
    expect(parseSearch(null)).toBeUndefined();
  });
});

describe('findCoin', () => {
  test('symbol 大小写不敏感;同名取排名靠前的', () => {
    expect(findCoin(parseSearch(searchBitcoin) ?? [], 'BTC')?.id).toBe('bitcoin');
    expect(findCoin(parseSearch(searchBitcoin) ?? [], 'bch')?.id).toBe('bitcoin-cash');
    expect(findCoin(parseSearch(searchBitcoin) ?? [], 'ETH')).toBeUndefined();
  });

  test('排名缺失的候选排在后面', () => {
    const hit = findCoin([
      { id: 'no-rank', symbol: 'btc', name: 'No rank' },
      { id: 'ranked', symbol: 'BTC', name: 'Ranked', marketCapRank: 3 },
    ], 'BTC');
    expect(hit?.id).toBe('ranked');
  });
});

describe('parseCoin', () => {
  test('描述去 HTML,链接只留 http(s)', () => {
    const profile = parseCoin(coinBitcoin);
    expect(profile).toBeDefined();
    if (profile === undefined) return;

    expect(profile.description).toBe(
      'Bitcoin is the first decentralized cryptocurrency. Learn more & read the whitepaper. It runs on a peer-to-peer network.',
    );
    expect(profile.description).not.toContain('<');
    expect(profile.homepageUrls).toEqual(['http://www.bitcoin.org']);
    expect(profile.blockchainUrls).toEqual(['https://blockchair.com/bitcoin']);
    expect(profile.categories).toEqual(['Cryptocurrency', 'Layer 1 (L1)', 'Proof of Work (PoW)']);
    expect(profile.genesisDate).toBe('2009-01-03');
    expect(profile.market.priceUsd).toBe(67234.56);
    expect(profile.market.totalSupply).toBe(21000000);
  });

  test('空描述/坏链接不产生字段', () => {
    const profile = parseCoin(coinShib);
    expect(profile).toBeDefined();
    if (profile === undefined) return;
    expect(profile.description).toBeUndefined();
    expect(profile.homepageUrls).toEqual([]);
    expect(profile.blockchainUrls).toEqual([]);
    expect(profile.market.priceUsd).toBeUndefined();
  });

  test('不是一只币的文档 → undefined', () => {
    expect(parseCoin({})).toBeUndefined();
    expect(parseCoin({ id: 'bitcoin' })).toBeUndefined();
    expect(parseCoin([])).toBeUndefined();
    expect(parseCoin(null)).toBeUndefined();
  });
});

describe('documentOf', () => {
  test('四段齐全,值按面板习惯格式化', () => {
    const profile = parseCoin(coinBitcoin);
    expect(profile).toBeDefined();
    if (profile === undefined) return;
    const document = documentOf(profile, NOW);

    expect(document.title).toBe('Bitcoin');
    expect(document.subtitle).toBe('BTC · CoinGecko');
    expect(document.updatedAt).toBe(NOW);
    expect(document.sections.map((section) => section.id)).toEqual([
      'coin-overview', 'coin-description', 'coin-market', 'coin-links',
    ]);

    expect(factOf(document, 'coin-overview', '名称')).toBe('Bitcoin');
    expect(factOf(document, 'coin-overview', '代码')).toBe('BTC');
    expect(factOf(document, 'coin-overview', '市值排名')).toBe('#1');
    expect(factOf(document, 'coin-overview', '创世日期')).toBe('2009-01-03');
    expect(factOf(document, 'coin-overview', '分类')).toContain('Layer 1');

    const description = sectionOf(document, 'coin-description');
    expect(description?.kind).toBe('text');
    if (description?.kind === 'text') {
      expect(description.text).not.toContain('<a');
      expect(description.text).toContain('decentralized cryptocurrency');
    }

    expect(factOf(document, 'coin-market', '最新价 USD')).toBe('$67,234.56');
    expect(factOf(document, 'coin-market', '24h涨跌')).toBe('+1.23%');
    expect(factOf(document, 'coin-market', '市值')).toBe('$1.32T');
    expect(factOf(document, 'coin-market', '24h成交额')).toBe('$23.40B');
    expect(factOf(document, 'coin-market', '流通量')).toBe('19,700,000');
    expect(factOf(document, 'coin-market', '总量')).toBe('21,000,000');

    expect(factOf(document, 'coin-links', '官网')).toBe('http://www.bitcoin.org');
    expect(factOf(document, 'coin-links', '区块链浏览器')).toBe('https://blockchair.com/bitcoin');
  });

  test('缺描述/链接/行情时只剩概况,不造空段', () => {
    const profile = parseCoin(coinShib);
    expect(profile).toBeDefined();
    if (profile === undefined) return;
    const document = documentOf(profile, NOW);

    expect(document.sections.map((section) => section.id)).toEqual(['coin-overview']);
    expect(factOf(document, 'coin-overview', '市值排名')).toBe('#15');
    expect(factOf(document, 'coin-overview', '创世日期')).toBe('—');
    expect(factOf(document, 'coin-overview', '分类')).toBe('—');
  });

  test('部分行情缺失时保留行结构,缺的写破折号', () => {
    const profile = parseCoin({
      id: 'partial',
      symbol: 'prt',
      name: 'Partial',
      market_data: { current_price: { usd: 0.00001234 } },
    });
    expect(profile).toBeDefined();
    if (profile === undefined) return;
    const document = documentOf(profile, NOW);

    expect(factOf(document, 'coin-market', '最新价 USD')).toBe('$0.00001234');
    expect(factOf(document, 'coin-market', '24h涨跌')).toBe('—');
    expect(factOf(document, 'coin-market', '市值')).toBe('—');
    expect(factOf(document, 'coin-market', '流通量')).toBe('—');
  });
});
