// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 发现页卡片对应的场景声明。
 *
 * 卡片的载荷契约归首页所有：卡片组件只认这里的形状，provider 的 dataset 形状
 * 由各自的绑定用 `adapt` 折过来。同一个槽位有几个可互换的源时，场景负责选源、
 * 熔断与回退；只有一个源时卡片仍可直连 dataset，场景只是多一层壳。
 *
 * 兼容列（例如资金榜的「主力净额」与新浪的「净额」）不在这里细分：场景只要求
 * 标的与必须字段，卡片按实际载荷决定画哪一列。
 *
 * @module dsh-invest-home/shared/card-scenes
 */

import type { SceneDeclaration } from 'dsh-invest';

/** 卡片场景版本；载荷形状变化时 +1。 */
export const HOME_CARD_SCENE_VERSION = 1;

export const SCENE_TODAY = 'home:today';
export const SCENE_HOT_STOCKS = 'home:hot-stocks';
export const SCENE_HOT_SECTORS = 'home:hot-sectors';
export const SCENE_LIMIT_UP = 'home:limit-up';
export const SCENE_TURNOVER = 'home:turnover';
export const SCENE_CAPITAL_FLOW = 'home:capital-flow';
export const SCENE_CALENDAR = 'home:calendar';

type Verdict = true | string;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function optionalNumber(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return value === undefined || isNumber(value) ? undefined : `${key} 不是有限数`;
}

function optionalText(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return value === undefined || typeof value === 'string' ? undefined : `${key} 不是字符串`;
}

function rowsOf(data: unknown, what: string): readonly unknown[] | string {
  if (!isRecord(data)) return '载荷不是对象';
  const rows = data[what];
  return Array.isArray(rows) ? rows : `${what} 不是数组`;
}

/** 逐行跑校验；第一个坏行决定整份载荷的失败原因。 */
function checkRows(
  rows: readonly unknown[],
  element: string,
  check: (row: Record<string, unknown>) => string | undefined,
): Verdict {
  for (const row of rows) {
    if (!isRecord(row)) return `${element} 的元素不是对象`;
    const problem = check(row);
    if (problem !== undefined) return problem;
  }
  return true;
}

/** `{ items: NewsItem[] }`。 */
export function validateToday(data: unknown): Verdict {
  const rows = rowsOf(data, 'items');
  if (typeof rows === 'string') return rows;
  return checkRows(rows, 'items', (row) => {
    if (!isText(row['id'])) return 'item.id 不是字符串';
    if (!isText(row['title'])) return 'item.title 不是字符串';
    if (!isText(row['time'])) return 'item.time 不是字符串';
    return undefined;
  });
}

/** `{ rows: [{ ticker, name, price, changePct, turnover? }] }`。 */
export function validateHotStocks(data: unknown): Verdict {
  const rows = rowsOf(data, 'rows');
  if (typeof rows === 'string') return rows;
  return checkRows(rows, 'rows', (row) => {
    if (!isText(row['ticker'])) return 'row.ticker 不是字符串';
    if (!isText(row['name'])) return 'row.name 不是字符串';
    if (!isNumber(row['price'])) return 'row.price 不是有限数';
    if (!isNumber(row['changePct'])) return 'row.changePct 不是有限数';
    return optionalNumber(row, 'turnover');
  });
}

/** `{ rows: [{ code, name, changePct, leader?, inflow? }] }`。 */
export function validateHotSectors(data: unknown): Verdict {
  const rows = rowsOf(data, 'rows');
  if (typeof rows === 'string') return rows;
  return checkRows(rows, 'rows', (row) => {
    if (!isText(row['code'])) return 'row.code 不是字符串';
    if (!isText(row['name'])) return 'row.name 不是字符串';
    if (!isNumber(row['changePct'])) return 'row.changePct 不是有限数';
    return optionalText(row, 'leader') ?? optionalNumber(row, 'inflow');
  });
}

/** `{ count, rows: [{ ticker, name, price, changePct, ... }] }`。 */
export function validateLimitUp(data: unknown): Verdict {
  const rows = rowsOf(data, 'rows');
  if (typeof rows === 'string') return rows;
  if (!isRecord(data)) return '载荷不是对象';
  if (!isNumber(data['count'])) return 'count 不是有限数';
  return checkRows(rows, 'rows', (row) => {
    if (!isText(row['ticker'])) return 'row.ticker 不是字符串';
    if (!isText(row['name'])) return 'row.name 不是字符串';
    if (!isNumber(row['price'])) return 'row.price 不是有限数';
    if (!isNumber(row['changePct'])) return 'row.changePct 不是有限数';
    if (row['streak'] !== undefined) {
      if (!isNumber(row['streak'])) return 'row.streak 不是有限数';
    }
    for (const key of ['time', 'reason', 'industry'] as const) {
      const problem = optionalText(row, key);
      if (problem !== undefined) return problem;
    }
    return undefined;
  });
}

/** `{ points: [{ date, amount }] }`。 */
export function validateTurnover(data: unknown): Verdict {
  const rows = rowsOf(data, 'points');
  if (typeof rows === 'string') return rows;
  return checkRows(rows, 'points', (row) => {
    if (!isText(row['date']) || !/^\d{4}-\d{2}-\d{2}$/.test(row['date'])) return 'point.date 不是 YYYY-MM-DD';
    if (!isNumber(row['amount']) || row['amount'] < 0) return 'point.amount 不是有限非负数';
    return undefined;
  });
}

/** `{ rows: [{ ticker, name, price?, changePct?, mainNet?, netAmount? }] }`。 */
export function validateCapitalFlow(data: unknown): Verdict {
  const rows = rowsOf(data, 'rows');
  if (typeof rows === 'string') return rows;
  return checkRows(rows, 'rows', (row) => {
    if (!isText(row['ticker'])) return 'row.ticker 不是字符串';
    if (!isText(row['name'])) return 'row.name 不是字符串';
    for (const key of ['price', 'changePct', 'mainNet', 'mainPct', 'netAmount', 'netPct'] as const) {
      const problem = optionalNumber(row, key);
      if (problem !== undefined) return problem;
    }
    return undefined;
  });
}

/** `{ rows: [{ date, event, ... }] }`。 */
export function validateCalendar(data: unknown): Verdict {
  const rows = rowsOf(data, 'rows');
  if (typeof rows === 'string') return rows;
  return checkRows(rows, 'rows', (row) => {
    if (!isText(row['date']) || !/^\d{4}-\d{2}-\d{2}$/.test(row['date'])) return 'row.date 不是 YYYY-MM-DD';
    if (!isText(row['event'])) return 'row.event 不是字符串';
    const importance = row['importance'];
    if (importance !== undefined && (!isNumber(importance) || !Number.isInteger(importance) || importance < 1 || importance > 4)) {
      return 'row.importance 不是 1–4 的整数';
    }
    for (const key of ['time', 'country', 'previous', 'forecast', 'actual', 'url', 'foresight'] as const) {
      const problem = optionalText(row, key);
      if (problem !== undefined) return problem;
    }
    return undefined;
  });
}

function title(zh: string, en: string): { zh: string; en: string } {
  return { zh: `主页 > 卡片 > ${zh}`, en: `Home > Cards > ${en}` };
}

/** 发现页卡片场景；按主源在前的顺序声明候选。 */
export const HOME_CARD_SCENES: readonly SceneDeclaration[] = [
  {
    id: SCENE_TODAY,
    version: HOME_CARD_SCENE_VERSION,
    title: title('今天炒什么', "What's hot today"),
    validate: validateToday,
    order: ['eastmoney:headlines', 'sina:news-roll'],
  },
  {
    id: SCENE_HOT_STOCKS,
    version: HOME_CARD_SCENE_VERSION,
    title: title('热门股票', 'Hot stocks'),
    validate: validateHotStocks,
    order: ['eastmoney:hot-stocks', 'sina:a-share-movers'],
  },
  {
    id: SCENE_HOT_SECTORS,
    version: HOME_CARD_SCENE_VERSION,
    title: title('热门板块', 'Hot sectors'),
    validate: validateHotSectors,
    order: ['eastmoney:hot-sectors', 'sina:sector-boards'],
  },
  {
    id: SCENE_LIMIT_UP,
    version: HOME_CARD_SCENE_VERSION,
    title: title('涨停聚焦', 'Limit-up focus'),
    validate: validateLimitUp,
    order: ['eastmoney:limit-up', 'ths:limit-up'],
  },
  {
    id: SCENE_TURNOVER,
    version: HOME_CARD_SCENE_VERSION,
    title: title('成交趋势', 'Turnover trend'),
    validate: validateTurnover,
    order: ['tencent:turnover', 'eastmoney:turnover'],
  },
  {
    id: SCENE_CAPITAL_FLOW,
    version: HOME_CARD_SCENE_VERSION,
    title: title('主力资金', 'Main funds'),
    validate: validateCapitalFlow,
    order: ['eastmoney:capital-flow', 'sina:a-share-inflow'],
  },
  {
    id: SCENE_CALENDAR,
    version: HOME_CARD_SCENE_VERSION,
    title: title('财经日历', 'Financial calendar'),
    validate: validateCalendar,
    order: ['eastmoney:calendar', 'forex-factory:calendar'],
  },
];
