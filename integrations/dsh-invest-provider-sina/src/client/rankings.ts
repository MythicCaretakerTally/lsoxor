/**
 * 新浪在首页「热榜」里注册的可转债榜单。
 *
 * 用 `sina:convertibles` 而不是东财的可转债表：后者没有当日涨跌幅，只有条款与
 * 溢价；榜单要的是涨跌/成交额。
 *
 * @module dsh-invest-provider-sina/client/rankings
 */

import type {
  HomeRankingsSlotName,
  RankingColumn,
  RankingEntry,
  RankingPanelComponent,
  RankingPanelProps,
} from 'dsh-invest-home/client/service';
import { SINA_METALS_DATASET, SINA_WORLD_INDICES_DATASET } from '../shared/datasets.ts';

const HOME_RANKINGS_SLOT: HomeRankingsSlotName = 'dsh-invest-home.rankings';
const DATASET = 'sina:convertibles';

interface SlotsLike {
  inject(name: string, fn: () => (() => void) | void): () => void;
  register(spec: Record<string, unknown>, component: unknown): () => void;
  entries?(name: string): unknown;
}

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

const PRICE: RankingColumn = {
  key: 'price',
  label: { zh: '价格', en: 'Price' },
  path: 'price',
  kind: 'price',
  decimals: 3,
};

const CHANGE: RankingColumn = {
  key: 'changePct',
  label: { zh: '涨跌', en: 'Change' },
  path: 'changePct',
  kind: 'percent',
  tone: 'change',
};

const AMOUNT: RankingColumn = {
  key: 'amount',
  label: { zh: '成交额', en: 'Turnover' },
  path: 'amount',
  kind: 'money',
  tier: 'secondary',
};

function convertibleInstrumentOf(code: string): { readonly venue: string; readonly ticker: string } | undefined {
  if (!/^\d{6}$/.test(code)) return undefined;
  if (code.startsWith('11')) {
    const venue = 'eastmoney.sh.stock';
    return { venue, ticker: code };
  }
  if (code.startsWith('12')) {
    const venue = 'eastmoney.sz.stock';
    return { venue, ticker: code };
  }
  return undefined;
}

function instrumentFor(row: Readonly<Record<string, unknown>>) {
  const code = textOf(row['code']);
  const target = code === undefined ? undefined : convertibleInstrumentOf(code);
  if (target === undefined) return undefined;
  return {
    id: target.ticker,
    target,
    template: 'market:bond',
    ...(textOf(row['name']) === undefined ? {} : { name: textOf(row['name'])! }),
  };
}

function entry(id: string, zh: string, en: string, order: number, sort: 'gainers' | 'amount' | 'losers'): RankingEntry {
  return {
    id,
    label: { zh, en },
    order,
    category: 'convertible',
    dataset: { id: DATASET, params: { limit: 100, sort } },
    itemsPath: 'rows',
    row: { idPath: 'code', namePath: 'name', codePath: 'code' },
    columns: [PRICE, CHANGE, AMOUNT],
    instrumentOf: instrumentFor,
  };
}

const METAL_NAMES: Readonly<Record<string, string>> = {
  xau: '伦敦金',
  xag: '伦敦银',
  gc: '纽约金',
  si: '纽约银',
  au: '沪金',
  ag: '沪银',
  '518880': '黄金ETF',
  '161226': '白银LOF',
};

const WORLD_NAMES: Readonly<Record<string, string>> = {
  hsi: '恒生指数',
  hscei: '国企指数',
  nikkei: '日经225',
  ftse: '富时100',
  dax: '德国DAX',
  cac: '法国CAC',
  dji: '道琼斯',
  nasdaq: '纳斯达克',
  sp500: '标普500',
};

function quoteEntry(
  id: string,
  category: 'commodity' | 'global',
  zh: string,
  en: string,
  dataset: string,
  names: Readonly<Record<string, string>>,
): RankingEntry {
  return {
    id,
    label: { zh, en },
    order: 10,
    category,
    dataset: { id: dataset },
    itemsPath: 'quotes',
    row: { idPath: 'id', namePath: 'name', codePath: 'id' },
    columns: [PRICE, CHANGE],
    normalize: (row) => {
      const code = typeof row['id'] === 'string' ? row['id'] : '';
      return { ...row, name: names[code] ?? code };
    },
  };
}

const ENTRIES: readonly RankingEntry[] = [
  entry('sina:convertible-gainers', '涨幅', 'Gainers', 10, 'gainers'),
  entry('sina:convertible-amount', '成交额', 'Turnover', 20, 'amount'),
  entry('sina:convertible-losers', '跌幅', 'Losers', 30, 'losers'),
  quoteEntry('sina:metals', 'commodity', '黄金白银', 'Metals', SINA_METALS_DATASET, METAL_NAMES),
  quoteEntry('sina:world-indices', 'global', '全球指数', 'World indices', SINA_WORLD_INDICES_DATASET, WORLD_NAMES),
];

const RANKINGS: readonly RankingRegistration[] = ENTRIES.map((one) => ({
  entry: one,
  component: panelFor(one),
}));

function seated(slots: SlotsLike, id: string): boolean {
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
 * 注册可转债的三条榜。
 * @param slots - 席位面。
 * @returns 撤销函数。
 */
export function registerRankings(slots: SlotsLike): () => void {
  try {
    return slots.inject(HOME_RANKINGS_SLOT, () => {
      const disposers: Array<() => void> = [];
      for (const { entry: spec, component } of RANKINGS) {
        if (seated(slots, spec.id)) continue;
        try {
          disposers.push(slots.register({
            name: HOME_RANKINGS_SLOT,
            id: spec.id,
            order: spec.order ?? 0,
          }, component));
        } catch (error) {
          console.warn(`[sina] 榜单注册被拒(${spec.id}):${String(error)}`);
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
}

/** 测试与诊断用：注册的榜单 id。 */
export const RANKING_IDS: readonly string[] = ENTRIES.map((one) => one.id);
