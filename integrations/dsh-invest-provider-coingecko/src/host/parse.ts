// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * CoinGecko 响应的字段映射。
 *
 * 两段上游:搜索(`/search`)给 `coins[]`,资料(`/coins/<id>`)给一只币的完整
 * 文档。这里把它们收窄成面板认识的 `ProfileDocument`,并对上游的 `null` /
 * 空串 / 非 http(s) 链接做过滤 —— 不把原始 JSON 直接塞进契约。
 *
 * @module dsh-invest-provider-coingecko/host/parse
 */

import type { ProfileDocument, ProfileFact, ProfileSection } from 'dsh-invest';
import { sameCoinSymbol } from './symbol.ts';

/** 搜索结果里我们真正用到的一行。 */
export interface CoinSearchHit {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly marketCapRank?: number;
}

/** 资料里的市场段(缺失的字段就是 undefined,不补 0)。 */
export interface CoinMarketData {
  readonly priceUsd?: number;
  readonly change24h?: number;
  readonly marketCapUsd?: number;
  readonly volume24hUsd?: number;
  readonly circulatingSupply?: number;
  readonly totalSupply?: number;
}

/** 资料里本面板用到的字段。 */
export interface CoinProfile {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly description?: string;
  readonly categories: readonly string[];
  readonly homepageUrls: readonly string[];
  readonly blockchainUrls: readonly string[];
  readonly genesisDate?: string;
  readonly marketCapRank?: number;
  readonly market: CoinMarketData;
}

/** 对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 非空字符串(上游的 `null`/`''` 都按缺字段处理)。 */
function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text === '' ? undefined : text;
}

/** 数字或数字字符串;`null`/布尔/NaN 一律 undefined。 */
function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** 只保留 http(s) 外链;`javascript:` / 相对路径 / 空串都不算。 */
function httpUrlOf(value: unknown): string | undefined {
  const text = textOf(value);
  if (text === undefined) return undefined;
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? text : undefined;
  } catch {
    return undefined;
  }
}

/** 一组链接里的 http(s) 项。 */
function httpUrlsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map(httpUrlOf).filter((one): one is string => one !== undefined);
}

/**
 * 去 HTML 标签与常见实体。
 *
 * CoinGecko 的 `description.en` 里常有 `<a href=…>` 与 `&amp;`。面板的 text
 * section 只显示纯文本,所以在这里去掉标签、折叠空白;不保留任何 HTML。
 * @param raw - 上游描述。
 * @returns 纯文本。
 */
export function stripHtml(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d{1,7});/g, (match, code: string) => {
      const point = Number(code);
      return point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : match;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 解析 `/search`。
 * @param body - 上游 JSON。
 * @returns 搜索命中(可能为空);响应里没有 `coins` 数组时 undefined。
 */
export function parseSearch(body: unknown): CoinSearchHit[] | undefined {
  const record = recordOf(body);
  if (record === undefined) return undefined;
  const coins = record['coins'];
  if (!Array.isArray(coins)) return undefined;

  const hits: CoinSearchHit[] = [];
  for (const raw of coins) {
    const row = recordOf(raw);
    if (row === undefined) continue;
    const id = textOf(row['id']);
    const symbol = textOf(row['symbol']);
    const name = textOf(row['name']);
    if (id === undefined || symbol === undefined || name === undefined) continue;
    const rank = numberOf(row['market_cap_rank']);
    hits.push({
      id,
      symbol,
      name,
      ...(rank === undefined ? {} : { marketCapRank: rank }),
    });
  }
  return hits;
}

/**
 * 在搜索结果里找 symbol 等于 base 的币。
 *
 * 同名 symbol 不止一个时取市值排名最靠前的(搜索响应通常已按市值排序,但
 * 不依赖这个顺序);没有排名的一律排在后面。
 * @param hits - `parseSearch` 的结果。
 * @param base - 归一化后的币种代码(大写)。
 * @returns 命中的一行;没有时 undefined。
 */
export function findCoin(hits: readonly CoinSearchHit[], base: string): CoinSearchHit | undefined {
  const matches = hits.filter((hit) => sameCoinSymbol(hit.symbol, base));
  if (matches.length === 0) return undefined;
  return matches.reduce((best, hit) => {
    const bestRank = best.marketCapRank ?? Number.POSITIVE_INFINITY;
    const hitRank = hit.marketCapRank ?? Number.POSITIVE_INFINITY;
    return hitRank < bestRank ? hit : best;
  });
}

/** `market_data.current_price.usd` 这类嵌套数值。 */
function usdOf(value: unknown): number | undefined {
  return numberOf(recordOf(value)?.['usd']);
}

/**
 * 解析 `/coins/<id>`。
 *
 * @param body - 上游 JSON。
 * @returns 收窄后的资料;不是一只币的文档(空对象/缺身份字段)时 undefined。
 */
export function parseCoin(body: unknown): CoinProfile | undefined {
  const record = recordOf(body);
  if (record === undefined) return undefined;

  const id = textOf(record['id']);
  const symbol = textOf(record['symbol']);
  const name = textOf(record['name']);
  if (id === undefined || symbol === undefined || name === undefined) return undefined;

  const descriptionRaw = textOf(recordOf(record['description'])?.['en']);
  const description = descriptionRaw === undefined ? undefined : stripHtml(descriptionRaw);

  const categories = Array.isArray(record['categories'])
    ? record['categories'].map(textOf).filter((one): one is string => one !== undefined)
    : [];

  const links = recordOf(record['links']);
  const homepageUrls = httpUrlsOf(links?.['homepage']);
  const blockchainUrls = httpUrlsOf(links?.['blockchain_site']);

  const genesisDate = textOf(record['genesis_date']);
  const marketCapRank = numberOf(record['market_cap_rank']);

  const marketData = recordOf(record['market_data']);
  const market: CoinMarketData = {
    priceUsd: usdOf(marketData?.['current_price']),
    change24h: numberOf(marketData?.['price_change_percentage_24h']),
    marketCapUsd: usdOf(marketData?.['market_cap']),
    volume24hUsd: usdOf(marketData?.['total_volume']),
    circulatingSupply: numberOf(marketData?.['circulating_supply']),
    totalSupply: numberOf(marketData?.['total_supply']),
  };

  return {
    id,
    symbol,
    name,
    ...(description === undefined || description === '' ? {} : { description }),
    categories,
    homepageUrls,
    blockchainUrls,
    ...(genesisDate === undefined ? {} : { genesisDate }),
    ...(marketCapRank === undefined ? {} : { marketCapRank }),
    market,
  };
}

/** 千分位;保留调用方给的小数位。 */
function withThousands(text: string): string {
  const [integer = '', fraction] = text.split('.');
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

/** 价格:大数两位小数,小数保留有效位;不做货币换算。 */
function priceText(value: number): string {
  if (value >= 1) return `$${withThousands(value.toFixed(2))}`;
  if (value >= 0.01) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(12).replace(/0+$/, '').replace(/\.$/, '')}`;
}

/** 市值/成交额的紧凑写法:`$1.32T` / `$23.40B` / `$67,234.56`。 */
function moneyText(value: number): string {
  const absolute = Math.abs(value);
  if (absolute >= 1e12) return `$${(value / 1e12).toFixed(2)}T`;
  if (absolute >= 1e9) return `$${(value / 1e9).toFixed(2)}B`;
  if (absolute >= 1e6) return `$${(value / 1e6).toFixed(2)}M`;
  return `$${withThousands(value.toFixed(2))}`;
}

/** 涨跌百分数;正数带 `+`。 */
function percentText(value: number): string {
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;
}

/** 供应量:整数千分位(币的供应量通常很大,不做 1.3B 这类换算以免丢精度)。 */
function supplyText(value: number): string {
  return withThousands(String(Math.round(value)));
}

/** 有值的 fact 才写;缺字段用破折号,让行结构稳定。 */
function fact(label: string, value: string | undefined): ProfileFact {
  return { label, value: value ?? '—' };
}

/**
 * 把收窄后的资料折成面板的 `ProfileDocument`。
 *
 * 四个 section 的 id 是契约的一部分:`coin-overview` / `coin-description` /
 * `coin-market` / `coin-links`。描述缺失时不造空文本段,链接全不合法时不造空段。
 *
 * @param profile - `parseCoin` 的结果。
 * @param now - 取数时刻(写进 `updatedAt`)。
 * @returns 面板文档。
 */
export function documentOf(profile: CoinProfile, now: number): ProfileDocument {
  const symbol = profile.symbol.toUpperCase();

  const overview: ProfileFact[] = [
    fact('名称', profile.name),
    fact('代码', symbol),
    fact('市值排名', profile.marketCapRank === undefined ? undefined : `#${profile.marketCapRank}`),
    fact('创世日期', profile.genesisDate),
    fact('分类', profile.categories.length === 0 ? undefined : profile.categories.join('、')),
  ];

  const market = profile.market;
  const hasMarket = [
    market.priceUsd,
    market.change24h,
    market.marketCapUsd,
    market.volume24hUsd,
    market.circulatingSupply,
    market.totalSupply,
  ].some((one) => one !== undefined);

  const sections: ProfileSection[] = [
    { id: 'coin-overview', title: '币种概况', kind: 'facts', facts: overview },
  ];

  if (profile.description !== undefined) {
    sections.push({ id: 'coin-description', title: '币种简介', kind: 'text', text: profile.description });
  }

  if (hasMarket) {
    sections.push({
      id: 'coin-market',
      title: '市场行情',
      kind: 'facts',
      facts: [
        fact('最新价 USD', market.priceUsd === undefined ? undefined : priceText(market.priceUsd)),
        fact('24h涨跌', market.change24h === undefined ? undefined : percentText(market.change24h)),
        fact('市值', market.marketCapUsd === undefined ? undefined : moneyText(market.marketCapUsd)),
        fact('24h成交额', market.volume24hUsd === undefined ? undefined : moneyText(market.volume24hUsd)),
        fact('流通量', market.circulatingSupply === undefined ? undefined : supplyText(market.circulatingSupply)),
        fact('总量', market.totalSupply === undefined ? undefined : supplyText(market.totalSupply)),
      ],
    });
  }

  const homepage = profile.homepageUrls[0];
  const blockchain = profile.blockchainUrls[0];
  if (homepage !== undefined || blockchain !== undefined) {
    sections.push({
      id: 'coin-links',
      title: '相关链接',
      kind: 'facts',
      facts: [
        ...(homepage === undefined ? [] : [{ label: '官网', value: homepage }]),
        ...(blockchain === undefined ? [] : [{ label: '区块链浏览器', value: blockchain }]),
      ],
    });
  }

  return {
    title: profile.name,
    subtitle: `${symbol} · CoinGecko`,
    updatedAt: now,
    sections,
  };
}
