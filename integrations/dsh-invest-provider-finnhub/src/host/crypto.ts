// free signals: https://194-242-56-10.sslip.io/m/gh
/** 加密 venue：交易所 × 交易对目录、付费 K 线与币种简况。 */

import { cashPaperExecution } from 'dsh-invest-executor-paper';
import type {
  DetailFacet,
  DetailPorts,
  DetailQuery,
  DetailResult,
  ProfileDocument,
  ProfileSection,
  VenueManifest,
} from 'dsh-invest';
import { CRYPTO_DESCRIPTION, CRYPTO_LABEL } from '../shared/descriptor.ts';
import type { FinnhubAuthOptions } from './auth.ts';
import { candleHistoryFacet } from './candle.ts';
import { exchangeCatalog } from './forex.ts';
import type { TokenGate } from './gate.ts';
import { callFinnhub, endpoint, FinnhubError } from './http.ts';
import { finnhubTradesFacet } from './stream.ts';
import { numberOf, recordOf, textOf } from './parse.ts';
import { cryptoAccepts, cryptoSymbolOf } from './symbol.ts';

/** 目录最多聚合多少家交易所；其余用 `finnhub:crypto-symbols` 单点读。 */
export const CRYPTO_EXCHANGE_CAP = 40;

/** 大数折成一行可读文本。 */
function compact(value: number): string {
  if (value >= 1e12) return `${(value / 1e12).toFixed(2)}T`;
  if (value >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(2)}K`;
  return String(Math.round(value));
}

/**
 * `/crypto/profile` → 简况文档。
 * @param body - 上游 JSON。
 * @param symbol - 请求的代码。
 * @param locale - 界面语言。
 * @returns 简况；没有这家币种时 undefined。
 */
export function cryptoProfileOf(body: unknown, symbol: string, locale: 'zh' | 'en'): ProfileDocument | undefined {
  const record = recordOf(body);
  if (record === undefined) return undefined;
  const name = textOf(record['name']);
  const longName = textOf(record['longName']);
  const description = textOf(record['description']);
  const website = textOf(record['website']);
  const launchDate = textOf(record['launchDate']);
  const proofType = textOf(record['proofType']);
  const marketCap = numberOf(record['marketCap']);
  const totalSupply = numberOf(record['totalSupply']);
  const maxSupply = numberOf(record['maxSupply']);
  const circulatingSupply = numberOf(record['circulatingSupply']);
  if (name === undefined && longName === undefined && marketCap === undefined) return undefined;

  const zh = locale === 'zh';
  const base: ProfileSection[] = [{
    id: 'crypto',
    title: zh ? '币种' : 'Asset',
    kind: 'facts',
    facts: [
      { label: zh ? '代码' : 'Symbol', value: symbol },
      ...(launchDate === undefined ? [] : [{ label: zh ? '上线日' : 'Launched', value: launchDate }]),
      ...(proofType === undefined ? [] : [{ label: zh ? '共识' : 'Proof', value: proofType }]),
    ],
  }];
  const supply = [
    ...(marketCap === undefined ? [] : [{ label: zh ? '市值' : 'Market cap', value: compact(marketCap) }]),
    ...(totalSupply === undefined ? [] : [{ label: zh ? '总供应' : 'Total supply', value: compact(totalSupply) }]),
    ...(circulatingSupply === undefined ? [] : [{ label: zh ? '流通量' : 'Circulating', value: compact(circulatingSupply) }]),
    ...(maxSupply === undefined ? [] : [{ label: zh ? '最大供应' : 'Max supply', value: compact(maxSupply) }]),
  ];
  const sections: ProfileSection[] = [
    ...base,
    ...(supply.length === 0 ? [] : [{ id: 'supply', title: zh ? '供给' : 'Supply', kind: 'facts' as const, facts: supply }]),
    ...(description === undefined ? [] : [{ id: 'about', title: zh ? '简介' : 'About', kind: 'text' as const, text: description }]),
    ...(website === undefined ? [] : [{ id: 'website', title: zh ? '官网' : 'Website', kind: 'text' as const, text: website }]),
  ];
  return {
    title: longName ?? name ?? symbol,
    subtitle: symbol,
    sections,
  };
}

/** 造加密详情切面（只有简况）。 */
export function cryptoDetailFacet(options: {
  readonly auth: FinnhubAuthOptions;
  readonly gate?: TokenGate;
  readonly base?: string;
  readonly now?: () => number;
}): DetailFacet {
  const now = options.now ?? (() => Date.now());
  return {
    caps: { sections: ['profile'], planes: ['crypto:spot'] },
    accepts: (ref) => ref.venue === 'finnhub.crypto',
    async profile(q: DetailQuery, ports: DetailPorts): Promise<DetailResult<ProfileDocument>> {
      const symbol = cryptoSymbolOf(q.ticker);
      if (symbol === undefined) return { ok: false, code: 'bad-args', message: `${q.ticker} 不是加密代码` };
      try {
        const body = await callFinnhub({
          fetch: (url, init) => ports.fetchJson(url, init),
          url: endpoint('/crypto/profile', { symbol }, options.base),
          auth: options.auth,
          ...(options.gate === undefined ? {} : { gate: options.gate }),
        });
        const profile = cryptoProfileOf(body, symbol, q.locale);
        if (profile === undefined) {
          return { ok: false, code: 'not-covered', message: `Finnhub 没有 ${symbol} 的币种简况` };
        }
        return { ok: true, data: profile, asOf: now() };
      } catch (error) {
        if (error instanceof FinnhubError && error.code === 'forbidden') {
          return { ok: false, code: 'not-covered', message: 'Finnhub 的币种简况需要付费档（HTTP 403）。' };
        }
        if (error instanceof FinnhubError && (error.code === 'missing-key' || error.code === 'unauthorized')) {
          return { ok: false, code: 'not-covered', message: error.message };
        }
        return { ok: false, code: 'upstream-error', message: error instanceof Error ? error.message : String(error) };
      }
    },
  };
}

/** 造加密 manifest。 */
export function cryptoManifest(options: {
  readonly auth: FinnhubAuthOptions;
  readonly gate?: TokenGate;
  readonly base?: string;
  readonly now?: () => number;
}): VenueManifest {
  const id = 'finnhub.crypto';
  return {
    id,
    display: CRYPTO_LABEL,
    description: CRYPTO_DESCRIPTION,
    assetClass: 'crypto',
    marketType: 'spot',
    requiresApiKey: true,
    markets: [{
      family: 'spot',
      display: { zh: '加密货币', en: 'Crypto' },
      symbols: { matches: cryptoAccepts },
    }],
    facets: {
      catalog: exchangeCatalog({
        auth: options.auth,
        ...(options.gate === undefined ? {} : { gate: options.gate }),
        ...(options.base === undefined ? {} : { base: options.base }),
        listPath: '/crypto/exchange',
        symbolsPath: '/crypto/symbol',
        cap: CRYPTO_EXCHANGE_CAP,
        normalize: cryptoSymbolOf,
        type: 'crypto',
        timeoutMs: 120_000,
      }),
      execution: cashPaperExecution(id, {
        market: 'spot', currency: 'USDT', lotSize: 0.00000001,
        tickerOf(raw) {
          const pair = cryptoSymbolOf(raw);
          return pair && /:[A-Z0-9]+USDT$/.test(pair) && !pair.endsWith(':USDTUSDT') ? pair : undefined;
        },
      }),
      history: candleHistoryFacet({
        auth: options.auth,
        ...(options.gate === undefined ? {} : { gate: options.gate }),
        ...(options.base === undefined ? {} : { base: options.base }),
        ...(options.now === undefined ? {} : { now: options.now }),
        path: '/crypto/candle',
        planes: { spot: 'crypto:spot' },
        symbolOf: cryptoSymbolOf,
        label: 'finnhub.crypto',
      }),
      detail: cryptoDetailFacet(options),
      stream: finnhubTradesFacet({ auth: options.auth, markets: ['spot'] }),
    },
  };
}
