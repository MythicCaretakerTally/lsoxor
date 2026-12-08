/**
 * 首页自己供客户端的榜：同花顺人气、四家期货交易所、CoinGecko 的三条币榜。
 *
 * 这些数据源没有客户端半（或首页本身就是它的客户端），所以组件留在这里；
 * 东财/新浪的榜由各自 provider 的 client 半注册。
 *
 * @module dsh-invest-home/client/rankings/builtin
 */

import { aShareInstrumentOf, cryptoInstrumentOf } from '../instrument-link.ts';
import type { RankingEntry, RankingPanelComponent, RankingPanelProps } from './types.ts';

/** 一条内置榜。 */
export interface HomeRankingBuiltin {
  readonly entry: RankingEntry;
  readonly component: RankingPanelComponent;
}

function panelFor(entry: RankingEntry): RankingPanelComponent {
  return Object.assign(
    (props: RankingPanelProps) => props.renderDefault(),
    { ranking: entry },
  );
}

function numberAt(row: Readonly<Record<string, unknown>>, key: string): number | undefined {
  const value = row[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function textAt(row: Readonly<Record<string, unknown>>, key: string): string | undefined {
  const value = row[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

const THS_HOT: RankingEntry = {
  id: 'dsh-invest-home:ths-hot',
  label: { zh: '人气', en: 'Popular' },
  order: 10,
  category: 'a-share',
  dataset: { id: 'ths:hot-list', params: { limit: 100, period: 'day' } },
  itemsPath: 'items',
  row: {
    idPath: 'ticker',
    namePath: 'name',
    codePath: 'ticker',
    subtitlePath: 'reason',
  },
  columns: [
    { key: 'rankChange', label: { zh: '名次变化', en: 'Rank change' }, path: 'rankChange', kind: 'delta', tier: 'secondary' },
    { key: 'changePct', label: { zh: '涨跌', en: 'Change' }, path: 'changePct', kind: 'percent', tone: 'change' },
  ],
  instrumentOf: (row) => {
    const ticker = textAt(row, 'ticker');
    const target = ticker === undefined ? undefined : aShareInstrumentOf(ticker, textAt(row, 'market'));
    if (target === undefined) return undefined;
    const name = textAt(row, 'name');
    return { id: target.ticker, target, ...(name === undefined ? {} : { name }) };
  },
};

const FUTURES: readonly { id: string; label: { zh: string; en: string }; order: number; dataset: string }[] = [
  { id: 'dsh-invest-home:futures-cffex', label: { zh: '中金所', en: 'CFFEX' }, order: 10, dataset: 'cffex:futures-daily' },
  { id: 'dsh-invest-home:futures-shfe', label: { zh: '上期所', en: 'SHFE' }, order: 20, dataset: 'shfe:futures-daily' },
  { id: 'dsh-invest-home:futures-czce', label: { zh: '郑商所', en: 'CZCE' }, order: 30, dataset: 'czce:futures-daily' },
  { id: 'dsh-invest-home:futures-ine', label: { zh: '能源中心', en: 'INE' }, order: 40, dataset: 'ine:futures-daily' },
];

function futuresEntry(one: (typeof FUTURES)[number]): RankingEntry {
  return {
    id: one.id,
    label: one.label,
    order: one.order,
    category: 'futures',
    dataset: { id: one.dataset, params: { limit: 4000 } },
    itemsPath: 'rows',
    row: {
      idPath: 'symbol',
      namePath: 'symbol',
      codePath: 'product',
      subtitlePath: 'deliveryMonth',
    },
    columns: [
      { key: 'close', label: { zh: '收盘', en: 'Close' }, path: 'close', kind: 'price', decimals: 2 },
      { key: 'changePct', label: { zh: '涨跌', en: 'Change' }, path: 'changePct', kind: 'percent', tone: 'change' },
      { key: 'volume', label: { zh: '成交量', en: 'Volume' }, path: 'volume', kind: 'integer', tier: 'secondary' },
      { key: 'openInterest', label: { zh: '持仓', en: 'OI' }, path: 'openInterest', kind: 'integer', tier: 'tertiary' },
    ],
    sort: { by: 'changePct', dir: 'desc' },
    normalize: (row) => {
      const close = numberAt(row, 'close') ?? numberAt(row, 'settle');
      const previous = numberAt(row, 'prevSettle');
      const changePct = close !== undefined && previous !== undefined && previous !== 0
        ? (close / previous - 1) * 100
        : null;
      return {
        ...row,
        ...(close === undefined ? {} : { close }),
        changePct,
      };
    },
  };
}

const CRYPTO_MARKET_CAP: RankingEntry = {
  id: 'dsh-invest-home:crypto-market-cap',
  label: { zh: '市值', en: 'Market cap' },
  order: 10,
  category: 'crypto',
  dataset: { id: 'coingecko:top-coins', params: { limit: 50, sort: 'market_cap' } },
  itemsPath: 'rows',
  row: { idPath: 'id', namePath: 'name', codePath: 'symbol' },
  columns: [
    { key: 'price', label: { zh: '价格', en: 'Price' }, path: 'price', kind: 'price', decimals: 2 },
    { key: 'changePct24h', label: { zh: '24h', en: '24h' }, path: 'changePct24h', kind: 'percent', tone: 'change' },
    { key: 'marketCap', label: { zh: '市值', en: 'Market cap' }, path: 'marketCap', kind: 'money', tier: 'secondary' },
  ],
  instrumentOf: (row) => {
    const symbol = textAt(row, 'symbol');
    const target = symbol === undefined ? undefined : cryptoInstrumentOf(symbol);
    if (target === undefined) return undefined;
    const name = textAt(row, 'name');
    return { id: target.ticker, target, ...(name === undefined ? {} : { name }) };
  },
};

const CRYPTO_GAINERS: RankingEntry = {
  ...CRYPTO_MARKET_CAP,
  id: 'dsh-invest-home:crypto-gainers',
  label: { zh: '涨幅', en: 'Gainers' },
  order: 20,
  dataset: { id: 'coingecko:top-coins', params: { limit: 50, sort: 'gainers' } },
};

const CRYPTO_VOLUME: RankingEntry = {
  ...CRYPTO_MARKET_CAP,
  id: 'dsh-invest-home:crypto-volume',
  label: { zh: '成交额', en: 'Turnover' },
  order: 30,
  dataset: { id: 'coingecko:top-coins', params: { limit: 50, sort: 'volume' } },
  columns: [
    { key: 'price', label: { zh: '价格', en: 'Price' }, path: 'price', kind: 'price', decimals: 2 },
    { key: 'changePct24h', label: { zh: '24h', en: '24h' }, path: 'changePct24h', kind: 'percent', tone: 'change' },
    { key: 'volume24h', label: { zh: '成交额', en: 'Turnover' }, path: 'volume24h', kind: 'money', tier: 'secondary' },
  ],
};

const BUILTINS: readonly HomeRankingBuiltin[] = [
  { entry: THS_HOT, component: panelFor(THS_HOT) },
  ...FUTURES.map((one) => {
    const entry = futuresEntry(one);
    return { entry, component: panelFor(entry) };
  }),
  ...([CRYPTO_MARKET_CAP, CRYPTO_GAINERS, CRYPTO_VOLUME] as const)
    .map((entry) => ({ entry, component: panelFor(entry) })),
];

/**
 * 首页内置榜。
 * @returns 条目与面板组件。
 */
export function homeRankingBuiltins(): readonly HomeRankingBuiltin[] {
  return BUILTINS;
}
