// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 持久化的 Vela 外观配置与宿主主题的边界。
 *
 * ## 为什么需要这一层
 *
 * Vela 的 `renderer.getConfig()` 会把主题颜色**解析成具体值**再序列化(它要让导出的
 * 模板能独立站住),而 `applyConfig()` 又把文档里的每个颜色当成用户选择。于是
 * 「亮色时候保存的完整配置」下次在深色宿主里恢复时,会把背景/文字/网格/边框全部
 * 钉回亮色 —— 宿主已经深色,图还是白底,而设置面板里的 Theme 行仍显示 dark
 * (那一行读的是宿主表面色,不是这份配置)。
 *
 * ## 哪些算「主题快照」
 *
 * 只有主题真正拥有的五个颜色:背景、文字、网格、轴边框、窗格分隔线。它们的值如果
 * **逐字等于某个内置调色板的值**,就当作快照摘掉,让这些字段回到 Vela 的「继承主题」
 * 语义(`null`)。用户真正改过的颜色(不等于任何调色板)一个都不动。代价是:把背景
 * 显式调成另一个主题的调色板值(深色下选纯白)也会被当成快照 —— 但「图表跟随宿主
 * 主题」正是本插件的约定,而那恰好是同一个值。
 *
 * ## 涨跌色也是快照
 *
 * 同一件事发生在蜡烛/OHLC/柱状图上:渲染器把「当前主题的涨跌色」解析成具体值写进
 * `candles.upColor` 等字段。若原样恢复,用户在设置里把「红涨绿跌」切成「绿涨红跌」
 * 后,旧图仍旧按上一套颜色画。所以两套内置语义色的四个值也按同一判据摘掉 ——
 * 用户自己挑的其它颜色一个都不动。
 *
 * ## 边界在哪
 *
 * 只处理持久化边界,不碰运行中的配置:读 storage / 写 storage、根文档的 `config`、
 * 直接落盘的 `getWorkspaceState()`。运行中的 `chart.setTheme()` 不会被这一层干预。
 *
 * @module dsh-invest/client/chart/config-theme
 */

import { DARK_THEME, LIGHT_THEME } from '@luxalgo/vela';
import { UP_DOWN_PALETTES } from '../color-scheme.ts';

/** 调色板里由主题拥有、需要识别的字段。 */
interface ThemeSurface {
  readonly background: string;
  readonly textColor: string;
  readonly gridColor: string;
  readonly borderColor: string;
}

/** 两个内置主题即可:宿主只在这两者之间切换,自定义主题不走这条持久化路径。 */
const SURFACES: readonly ThemeSurface[] = [DARK_THEME, LIGHT_THEME];

/** 某个分组里哪些键是主题颜色,以及它对应调色板的哪个字段。 */
type SurfacePick = (surface: ThemeSurface) => string;

const LAYOUT_COLORS: Readonly<Record<string, SurfacePick>> = {
  background: (surface) => surface.background,
  textColor: (surface) => surface.textColor,
};

const GRID_COLORS: Readonly<Record<string, SurfacePick>> = {
  color: (surface) => surface.gridColor,
};

const PRICE_SCALE_COLORS: Readonly<Record<string, SurfacePick>> = {
  borderColor: (surface) => surface.borderColor,
};

const PANE_COLORS: Readonly<Record<string, SurfacePick>> = {
  separatorColor: (surface) => surface.borderColor,
};

/** 只有普通对象(`{}`)才算对象:数组与 null 都不是配置。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** 颜色比较放宽大小写与空白:不该因为 `#FFFFFF` 写法和调色板不同就漏掉一个快照。 */
function sameColor(value: unknown, expected: string): boolean {
  return typeof value === 'string' && value.trim().toLowerCase() === expected.trim().toLowerCase();
}

/** 两套涨跌配色会写进系列色的四个值;之外的系列色都当用户定制。 */
const SERIES_PALETTE: ReadonlySet<string> = new Set([
  UP_DOWN_PALETTES.cn.up,
  UP_DOWN_PALETTES.cn.down,
  UP_DOWN_PALETTES.intl.up,
  UP_DOWN_PALETTES.intl.down,
]);

/** 三个系列分组里承载涨跌语义色的键。`candles` 的边框/影线默认跟随实体色。 */
const SERIES_COLOR_KEYS: Readonly<Record<string, readonly string[]>> = {
  candles: ['upColor', 'downColor', 'borderUpColor', 'borderDownColor', 'wickUpColor', 'wickDownColor'],
  bars: ['upColor', 'downColor'],
  columns: ['upColor', 'downColor'],
};

/**
 * 摘掉一个系列分组里「等于内置涨跌色」的字段。
 * @param group - `candles` / `bars` / `columns` 分组。
 * @param keys - 这个分组里的涨跌色键。
 * @returns 去掉快照后的分组;没有可摘的键时返回原对象。
 */
function withoutSeriesColors(
  group: Record<string, unknown> | undefined,
  keys: readonly string[],
): Record<string, unknown> | undefined {
  if (group === undefined) return undefined;
  let changed = false;
  const next: Record<string, unknown> = { ...group };
  for (const key of keys) {
    const value = group[key];
    if (typeof value === 'string' && SERIES_PALETTE.has(value.trim().toLowerCase())) {
      delete next[key];
      changed = true;
    }
  }
  if (!changed) return group;
  return Object.keys(next).length === 0 ? undefined : next;
}

/**
 * 摘掉一个分组里的主题颜色。
 * @param group - 原分组;不是对象时返回 `undefined`。
 * @param owned - 这个分组里由主题拥有的键。
 * @returns 一个新的分组;没有可摘的键时返回原对象(便于上层判断是否真的变了),
 *          所有键都被摘掉时返回 `undefined`。
 */
function withoutThemeColors(
  group: Record<string, unknown> | undefined,
  owned: Readonly<Record<string, SurfacePick>>,
): Record<string, unknown> | undefined {
  if (group === undefined) return undefined;
  let changed = false;
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(group)) {
    const pick = owned[key];
    if (pick !== undefined && SURFACES.some((surface) => sameColor(value, pick(surface)))) {
      changed = true;
      continue;
    }
    next[key] = value;
  }
  if (!changed) return group;
  return Object.keys(next).length === 0 ? undefined : next;
}

/**
 * 把一份持久化的外观配置里「只是主题快照」的颜色摘掉。
 *
 * 不就地修改输入:调用方可能是 Vela 自己交出来的对象,改它会污染运行中的配置。
 * @param config - `renderer.getConfig()` 的结果或任意未知 JSON。
 * @returns 摘掉快照后的配置;不是对象时原样返回。
 */
export function stripThemeEchoes(config: unknown): unknown {
  const root = recordOf(config);
  if (root === undefined) return config;

  let next = root;
  /** 只在真的有字段变化时才复制顶层对象。 */
  const setField = (key: string, value: unknown): void => {
    if (next === root) next = { ...root };
    if (value === undefined) delete next[key];
    else next[key] = value;
  };

  const layout = recordOf(root['layout']);
  const strippedLayout = withoutThemeColors(layout, LAYOUT_COLORS);
  if (strippedLayout !== layout) setField('layout', strippedLayout);

  const grid = recordOf(root['grid']);
  if (grid !== undefined) {
    const vertLines = recordOf(grid['vertLines']);
    const horzLines = recordOf(grid['horzLines']);
    const strippedVert = withoutThemeColors(vertLines, GRID_COLORS);
    const strippedHorz = withoutThemeColors(horzLines, GRID_COLORS);
    if (strippedVert !== vertLines || strippedHorz !== horzLines) {
      const nextGrid = { ...grid };
      if (strippedVert === undefined) delete nextGrid['vertLines'];
      else nextGrid['vertLines'] = strippedVert;
      if (strippedHorz === undefined) delete nextGrid['horzLines'];
      else nextGrid['horzLines'] = strippedHorz;
      setField('grid', Object.keys(nextGrid).length === 0 ? undefined : nextGrid);
    }
  }

  const priceScale = recordOf(root['priceScale']);
  const strippedPriceScale = withoutThemeColors(priceScale, PRICE_SCALE_COLORS);
  if (strippedPriceScale !== priceScale) setField('priceScale', strippedPriceScale);

  const panes = recordOf(root['panes']);
  const strippedPanes = withoutThemeColors(panes, PANE_COLORS);
  if (strippedPanes !== panes) setField('panes', strippedPanes);

  for (const [groupKey, keys] of Object.entries(SERIES_COLOR_KEYS)) {
    const group = recordOf(root[groupKey]);
    const stripped = withoutSeriesColors(group, keys);
    if (stripped !== group) setField(groupKey, stripped);
  }

  return next;
}

/**
 * 处理 Vela workspace 状态文档里的每一格外观配置。
 *
 * 状态文档本身是 Vela 的私有格式,这一层只认 `charts[].rendererConfig`;其它字段
 * (布局、指标账本、插件 `ext`)原样透传 —— 这个仓库的文档模型允许未知字段透传,
 * 这里也一样,不认识的字段不能因为一次读写就消失。
 * @param state - `workspace.getState()` / 解码后的存储文档。
 * @returns 处理后的文档;没有可处理的内容时返回原对象。
 */
export function stripWorkspaceThemeEchoes(state: unknown): unknown {
  const root = recordOf(state);
  if (root === undefined) return state;
  const charts = root['charts'];
  if (!Array.isArray(charts)) return state;

  let changed = false;
  const nextCharts = charts.map((cell) => {
    const record = recordOf(cell);
    if (record === undefined) return cell;
    const config = record['rendererConfig'];
    if (config === undefined) return cell;
    const stripped = stripThemeEchoes(config);
    if (stripped === config) return cell;
    changed = true;
    return { ...record, rendererConfig: stripped };
  });
  return changed ? { ...root, charts: nextCharts } : state;
}

/**
 * `workspaceThemeNeutralJson` 的输入是存储适配器里的原始字符串。
 *
 * 解析失败原样返回:存储里的坏数据不是这一层该"修"的,吞掉它只会让问题更难查。
 * 没有任何快照时也返回原字符串,让调用方(以及存储层的去重)看到完全相同的值。
 * @param raw - 存储适配器读到的字符串。
 * @returns 可安全写回的 JSON 字符串。
 */
export function workspaceThemeNeutralJson(raw: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return raw;
  }
  const stripped = stripWorkspaceThemeEchoes(parsed);
  return stripped === parsed ? raw : JSON.stringify(stripped);
}
