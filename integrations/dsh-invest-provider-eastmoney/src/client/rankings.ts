/**
 * 东财在首页「热榜」里注册的分类榜单。
 *
 * 描述符挂在面板组件上（`component.ranking`）：宿主的 list 席位只保留
 * `options` 的 id/order/priority。行点击映射留在这里，首页不复制代码段知识。
 *
 * @module dsh-invest-provider-eastmoney/client/rankings
 */

import type {
  HomeRankingsSlotName,
  RankingColumn,
  RankingEntry,
  RankingPanelComponent,
  RankingPanelProps,
} from 'dsh-invest-home/client/service';
import {
  BOARD_FLOW_DATASET,
  CAPITAL_FLOW_DATASET,
  ETF_QUOTES_DATASET,
  HK_MOVERS_DATASET,
  HOT_SECTORS_DATASET,
  HOT_STOCKS_DATASET,
  HOTSPOTS_DATASET,
  INDEX_QUOTES_DATASET,
  LHB_DATASET,
  LIMIT_UP_DATASET,
  MOVERS_DATASET,
  US_MOVERS_DATASET,
} from '../shared/datasets.ts';
import { instrumentTargetOf } from '../shared/descriptor.ts';

const HOME_RANKINGS_SLOT: HomeRankingsSlotName = 'dsh-invest-home.rankings';

interface RankingRegistration {
  readonly entry: RankingEntry;
  readonly component: RankingPanelComponent;
}

function panelFor(entry: RankingEntry): RankingPanelComponent {
  return Object.assign(
    (props: RankingPanelProps) => props.renderDefault(),
    { ranking: entry },
  );
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function price(decimals = 2): RankingColumn {
  return { key: 'price', label: { zh: '价格', en: 'Price' }, path: 'price', kind: 'price', decimals };
}

function change(tier: RankingColumn['tier'] = 'primary'): RankingColumn {
  return { key: 'changePct', label: { zh: '涨跌', en: 'Change' }, path: 'changePct', kind: 'percent', tone: 'change', tier };
}

function money(key: string, zh: string, en: string, tier: RankingColumn['tier'] = 'secondary'): RankingColumn {
  return { key, label: { zh, en }, path: key, kind: 'money', tone: 'change', tier };
}

function integer(key: string, zh: string, en: string, tier: RankingColumn['tier'] = 'secondary'): RankingColumn {
  return { key, label: { zh, en }, path: key, kind: 'integer', tier };
}

function text(key: string, zh: string, en: string, tier: RankingColumn['tier'] = 'tertiary'): RankingColumn {
  return { key, label: { zh, en }, path: key, kind: 'text', tier };
}

function rankingTargetOf(venue: string, ticker: string) {
  return { venue, ticker };
}

function aShareInstrument(row: Readonly<Record<string, unknown>>) {
  const ticker = textOf(row['ticker']);
  if (ticker === undefined) return undefined;
  const target = instrumentTargetOf(ticker);
  return { id: target.ticker, target, ...(textOf(row['name']) === undefined ? {} : { name: textOf(row['name'])! }) };
}

function etfInstrument(row: Readonly<Record<string, unknown>>) {
  const code = textOf(row['code']);
  if (code === undefined) return undefined;
  const target = instrumentTargetOf(code);
  return { id: target.ticker, target, ...(textOf(row['name']) === undefined ? {} : { name: textOf(row['name'])! }) };
}

function hkInstrument(row: Readonly<Record<string, unknown>>) {
  const code = textOf(row['code']);
  if (code === undefined || !/^\d{5}$/.test(code)) return undefined;
  const target = rankingTargetOf('eastmoney.hk.stock', code);
  return { id: target.ticker, target, ...(textOf(row['name']) === undefined ? {} : { name: textOf(row['name'])! }) };
}

function usInstrument(row: Readonly<Record<string, unknown>>) {
  const code = textOf(row['code']);
  if (code === undefined || !/^[A-Za-z][A-Za-z0-9.-]{0,9}$/.test(code)) return undefined;
  const target = rankingTargetOf('eastmoney.us.stock', code.toUpperCase());
  return { id: target.ticker, target, ...(textOf(row['name']) === undefined ? {} : { name: textOf(row['name'])! }) };
}

function indexInstrument(row: Readonly<Record<string, unknown>>) {
  const ticker = textOf(row['ticker']);
  if (ticker === undefined || !/^\d{6}$/.test(ticker)) return undefined;
  // 指数详情用腾讯的 K 线 venue：与行情页的四个指数同一来源，东财只供快照。
  const exchange = ticker.startsWith('399') ? 'sz' : 'sh';
  const target = rankingTargetOf('tencent.index', `${exchange}${ticker}`);
  return {
    id: target.ticker,
    target,
    template: 'market:index',
    ...(textOf(row['name']) === undefined ? {} : { name: textOf(row['name'])! }),
  };
}

function boardInstrument(row: Readonly<Record<string, unknown>>) {
  const code = textOf(row['code']);
  if (code === undefined || !/^BK\d{4}$/i.test(code)) return undefined;
  const target = rankingTargetOf('eastmoney.board', code.toUpperCase());
  return {
    id: target.ticker,
    target,
    template: 'market:board',
    ...(textOf(row['name']) === undefined ? {} : { name: textOf(row['name'])! }),
  };
}

const A_SHARE_GAINERS: RankingEntry = {
  id: 'eastmoney:a-share-gainers',
  label: { zh: '涨幅', en: 'Gainers' },
  order: 20,
  category: 'a-share',
  dataset: { id: HOT_STOCKS_DATASET, params: { limit: 100 } },
  itemsPath: 'rows',
  row: { idPath: 'ticker', namePath: 'name', codePath: 'ticker' },
  columns: [price(), change(), money('turnover', '成交额', 'Turnover')],
  instrumentOf: aShareInstrument,
};

const A_SHARE_MAIN_INFLOW: RankingEntry = {
  id: 'eastmoney:a-share-main-inflow',
  label: { zh: '主力净流入', en: 'Main inflow' },
  order: 30,
  category: 'a-share',
  dataset: { id: CAPITAL_FLOW_DATASET, params: { limit: 100 } },
  itemsPath: 'rows',
  row: { idPath: 'ticker', namePath: 'name', codePath: 'ticker' },
  columns: [
    money('mainNet', '主力净额', 'Main net', 'primary'),
    { key: 'mainPct', label: { zh: '净占比', en: 'Net %' }, path: 'mainPct', kind: 'percent', tone: 'change', tier: 'secondary' },
    // 第二源（新浪）只给全单净额；两列只会有其中一列有值，另一列自动隐藏。
    { key: 'netAmount', label: { zh: '净额', en: 'Net' }, path: 'netAmount', kind: 'money', tone: 'change', tier: 'secondary' },
    { key: 'netPct', label: { zh: '净占比', en: 'Net %' }, path: 'netPct', kind: 'percent', tone: 'change', tier: 'tertiary' },
    change('secondary'),
  ],
  instrumentOf: aShareInstrument,
};

const A_SHARE_LOSERS: RankingEntry = {
  id: 'eastmoney:a-share-losers',
  label: { zh: '跌幅', en: 'Losers' },
  order: 30,
  category: 'a-share',
  dataset: { id: MOVERS_DATASET, params: { limit: 100 } },
  itemsPath: 'losers',
  row: { idPath: 'ticker', namePath: 'name', codePath: 'ticker' },
  columns: [
    price(),
    change(),
    money('netInflow', '主力净额', 'Main net'),
    { key: 'netAmount', label: { zh: '净额', en: 'Net' }, path: 'netAmount', kind: 'money', tone: 'change', tier: 'secondary' },
  ],
  instrumentOf: aShareInstrument,
};

const A_SHARE_NET_OUTFLOW: RankingEntry = {
  id: 'eastmoney:a-share-net-outflow',
  label: { zh: '主力净流出', en: 'Net outflow' },
  order: 50,
  category: 'a-share',
  dataset: { id: MOVERS_DATASET, params: { limit: 100 } },
  itemsPath: 'netOutflow',
  row: { idPath: 'ticker', namePath: 'name', codePath: 'ticker' },
  columns: [
    money('netInflow', '主力净额', 'Main net'),
    { key: 'netAmount', label: { zh: '净额', en: 'Net' }, path: 'netAmount', kind: 'money', tone: 'change', tier: 'secondary' },
    change('secondary'),
  ],
  instrumentOf: aShareInstrument,
};

const A_SHARE_LIMIT_UP: RankingEntry = {
  id: 'eastmoney:a-share-limit-up',
  label: { zh: '涨停', en: 'Limit up' },
  order: 40,
  category: 'a-share',
  dataset: { id: LIMIT_UP_DATASET, params: { limit: 100 } },
  itemsPath: 'rows',
  row: { idPath: 'ticker', namePath: 'name', codePath: 'ticker', subtitlePath: 'reason' },
  columns: [
    change(),
    integer('streak', '连板', 'Streak', 'secondary'),
    text('time', '封板', 'Sealed'),
  ],
  instrumentOf: aShareInstrument,
};

const A_SHARE_LHB: RankingEntry = {
  id: 'eastmoney:a-share-lhb',
  label: { zh: '龙虎榜', en: 'Billboard' },
  order: 50,
  category: 'a-share',
  dataset: { id: LHB_DATASET, params: { limit: 100 } },
  itemsPath: 'rows',
  row: { idPath: 'ticker', namePath: 'name', codePath: 'ticker', subtitlePath: 'reason' },
  columns: [
    money('netBuy', '净买入', 'Net buy', 'primary'),
    change('secondary'),
  ],
  instrumentOf: aShareInstrument,
};

const SECTOR_GAINERS: RankingEntry = {
  id: 'eastmoney:sector-gainers',
  label: { zh: '涨幅', en: 'Gainers' },
  order: 10,
  category: 'sector',
  dataset: { id: HOT_SECTORS_DATASET, params: { limit: 100 } },
  itemsPath: 'rows',
  row: { idPath: 'code', namePath: 'name', codePath: 'code', subtitlePath: 'leader' },
  columns: [change(), money('inflow', '主力净流入', 'Main inflow')],
  instrumentOf: boardInstrument,
};

const SECTOR_INDUSTRY: RankingEntry = {
  id: 'eastmoney:sector-industry',
  label: { zh: '行业热点', en: 'Industry' },
  order: 20,
  category: 'sector',
  dataset: { id: HOTSPOTS_DATASET, params: { limit: 20 } },
  itemsPath: 'industry',
  row: { idPath: 'code', namePath: 'name', codePath: 'code' },
  columns: [change(), price()],
  unavailablePath: 'unavailable',
  section: 'industry',
  instrumentOf: boardInstrument,
};

const SECTOR_CONCEPT: RankingEntry = {
  id: 'eastmoney:sector-concept',
  label: { zh: '概念热点', en: 'Concepts' },
  order: 30,
  category: 'sector',
  dataset: { id: HOTSPOTS_DATASET, params: { limit: 20 } },
  itemsPath: 'concept',
  row: { idPath: 'code', namePath: 'name', codePath: 'code' },
  columns: [change(), price()],
  unavailablePath: 'unavailable',
  section: 'concept',
  instrumentOf: boardInstrument,
};

const SECTOR_FLOW: RankingEntry = {
  id: 'eastmoney:sector-flow',
  label: { zh: '主力资金', en: 'Main funds' },
  order: 40,
  category: 'sector',
  dataset: { id: BOARD_FLOW_DATASET, params: { limit: 100, boardType: 'industry', period: 'today' } },
  itemsPath: 'rows',
  row: { idPath: 'code', namePath: 'name', codePath: 'code', subtitlePath: 'leader' },
  columns: [money('mainNet', '主力净额', 'Main net'), change('secondary')],
  instrumentOf: boardInstrument,
};

const ETF_AMOUNT: RankingEntry = {
  id: 'eastmoney:etf-amount',
  label: { zh: '成交额', en: 'Turnover' },
  order: 10,
  category: 'etf',
  dataset: { id: ETF_QUOTES_DATASET, params: { limit: 100, sort: 'amount' } },
  itemsPath: 'rows',
  row: { idPath: 'code', namePath: 'name', codePath: 'code' },
  columns: [price(3), change(), money('amount', '成交额', 'Turnover')],
  instrumentOf: etfInstrument,
};

const ETF_GAINERS: RankingEntry = {
  id: 'eastmoney:etf-gainers',
  label: { zh: '涨幅', en: 'Gainers' },
  order: 20,
  category: 'etf',
  dataset: { id: ETF_QUOTES_DATASET, params: { limit: 100, sort: 'gainers' } },
  itemsPath: 'rows',
  row: { idPath: 'code', namePath: 'name', codePath: 'code' },
  columns: [price(3), change(), money('amount', '成交额', 'Turnover')],
  instrumentOf: etfInstrument,
};

const ETF_LOSERS: RankingEntry = {
  id: 'eastmoney:etf-losers',
  label: { zh: '跌幅', en: 'Losers' },
  order: 30,
  category: 'etf',
  dataset: { id: ETF_QUOTES_DATASET, params: { limit: 100, sort: 'losers' } },
  itemsPath: 'rows',
  row: { idPath: 'code', namePath: 'name', codePath: 'code' },
  columns: [price(3), change(), money('amount', '成交额', 'Turnover')],
  instrumentOf: etfInstrument,
};

const INDEX_NAMES: Readonly<Record<string, string>> = {
  sse: '上证指数',
  szse: '深证成指',
  chinext: '创业板指',
  star50: '科创50',
};

const INDEX_QUOTES: RankingEntry = {
  id: 'eastmoney:index-quotes',
  label: { zh: '指数', en: 'Indices' },
  order: 10,
  category: 'index',
  dataset: { id: INDEX_QUOTES_DATASET },
  itemsPath: 'quotes',
  row: { idPath: 'id', namePath: 'name', codePath: 'ticker' },
  columns: [price(), change(), money('amount', '成交额', 'Turnover')],
  normalize: (row) => {
    const id = typeof row['id'] === 'string' ? row['id'] : '';
    return { ...row, name: INDEX_NAMES[id] ?? id };
  },
  instrumentOf: indexInstrument,
};

function overseasEntry(input: {
  id: string;
  label: { zh: string; en: string };
  order: number;
  category: 'hk' | 'us';
  dataset: string;
  section: 'gainers' | 'losers';
  instrumentOf: RankingEntry['instrumentOf'];
}): RankingEntry {
  return {
    id: input.id,
    label: input.label,
    order: input.order,
    category: input.category,
    dataset: { id: input.dataset, params: { limit: 50 } },
    itemsPath: input.section,
    row: { idPath: 'code', namePath: 'name', codePath: 'code' },
    columns: [price(), change()],
    unavailablePath: 'unavailable',
    section: input.section,
    ...(input.instrumentOf === undefined ? {} : { instrumentOf: input.instrumentOf }),
  };
}

const ENTRIES: readonly RankingEntry[] = [
  A_SHARE_GAINERS,
  A_SHARE_MAIN_INFLOW,
  A_SHARE_LOSERS,
  A_SHARE_NET_OUTFLOW,
  A_SHARE_LIMIT_UP,
  A_SHARE_LHB,
  SECTOR_GAINERS,
  SECTOR_INDUSTRY,
  SECTOR_CONCEPT,
  SECTOR_FLOW,
  ETF_AMOUNT,
  ETF_GAINERS,
  ETF_LOSERS,
  overseasEntry({
    id: 'eastmoney:hk-gainers', label: { zh: '涨幅', en: 'Gainers' }, order: 10,
    category: 'hk', dataset: HK_MOVERS_DATASET, section: 'gainers', instrumentOf: hkInstrument,
  }),
  overseasEntry({
    id: 'eastmoney:hk-losers', label: { zh: '跌幅', en: 'Losers' }, order: 20,
    category: 'hk', dataset: HK_MOVERS_DATASET, section: 'losers', instrumentOf: hkInstrument,
  }),
  overseasEntry({
    id: 'eastmoney:us-gainers', label: { zh: '涨幅', en: 'Gainers' }, order: 10,
    category: 'us', dataset: US_MOVERS_DATASET, section: 'gainers', instrumentOf: usInstrument,
  }),
  overseasEntry({
    id: 'eastmoney:us-losers', label: { zh: '跌幅', en: 'Losers' }, order: 20,
    category: 'us', dataset: US_MOVERS_DATASET, section: 'losers', instrumentOf: usInstrument,
  }),
  INDEX_QUOTES,
];

const RANKINGS: readonly RankingRegistration[] = ENTRIES.map((entry) => ({
  entry,
  component: panelFor(entry),
}));

function seated(slots: { entries?(name: string): unknown }, id: string): boolean {
  let entries: unknown;
  try {
    entries = slots.entries?.(HOME_RANKINGS_SLOT);
  } catch {
    return false;
  }
  if (!Array.isArray(entries)) return false;
  for (const entry of entries) {
    const record = typeof entry === 'object' && entry !== null ? entry as Record<string, unknown> : undefined;
    const options = typeof record?.['options'] === 'object' && record['options'] !== null
      ? record['options'] as Record<string, unknown>
      : undefined;
    if (options?.['id'] === id || options?.['key'] === id) return true;
  }
  return false;
}

/**
 * 注册东财的榜单。
 * @param ctx - 浏览器半 context。
 * @param slots - 席位面。
 */
export function registerRankings(
  ctx: { effect(fn: () => (() => void) | void, label?: string): unknown },
  slots: {
    inject(name: string, fn: () => (() => void) | void): () => void;
    register(spec: Record<string, unknown>, component: unknown): () => void;
    entries?(name: string): unknown;
  },
): void {
  ctx.effect(() => {
    try {
      return slots.inject(HOME_RANKINGS_SLOT, () => {
        const disposers: Array<() => void> = [];
        for (const { entry, component } of RANKINGS) {
          if (seated(slots, entry.id)) continue;
          try {
            disposers.push(slots.register({
              name: HOME_RANKINGS_SLOT,
              id: entry.id,
              order: entry.order ?? 0,
            }, component));
          } catch (error) {
            console.warn(`[eastmoney] 榜单注册被拒(${entry.id}):${String(error)}`);
          }
        }
        return () => {
          for (const dispose of disposers.reverse()) {
            try {
              dispose();
            } catch {
              /* 已清理 */
            }
          }
        };
      });
    } catch {
      return () => {};
    }
  }, 'eastmoney:rankings');
}

/** 测试与诊断用：注册的榜单 id。 */
export const RANKING_IDS: readonly string[] = ENTRIES.map((entry) => entry.id);
