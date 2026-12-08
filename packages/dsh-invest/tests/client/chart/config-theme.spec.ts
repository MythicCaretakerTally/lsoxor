// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 外观配置与宿主主题的边界。
 *
 * 根因证据用**真 Vela** 的 `NativeRenderer`:它不需要挂载就能 `applyConfig` /
 * `getConfig`,而 bug 正是这两步的往返 —— `getConfig()` 把主题颜色解析成具体值写进
 * chart.json,下次 `applyConfig` 又把这份快照当成用户选择盖回来。
 *
 * @module tests/client/chart/config-theme
 */

import { describe, expect, it } from 'vitest';
import { DARK_THEME, LIGHT_THEME, NativeRenderer } from '@luxalgo/vela';
import {
  stripThemeEchoes,
  stripWorkspaceThemeEchoes,
  workspaceThemeNeutralJson,
} from '../../../src/client/chart/config-theme.ts';

/**
 * 在亮色主题下 `renderer.getConfig()` 得到的完整外观文档。
 *
 * 不是手写的最小 patch:真实文件里每一项都在,这正是「快照」会钉死主题的前提。
 */
const LIGHT_SNAPSHOT = {
  version: 1,
  layout: { background: LIGHT_THEME.background, textColor: LIGHT_THEME.textColor, fontFamily: 'sans-serif', fontSize: 11 },
  grid: {
    vertLines: { visible: true, color: LIGHT_THEME.gridColor },
    horzLines: { visible: false, color: LIGHT_THEME.gridColor },
  },
  crosshair: { color: '#9aa0ad', width: 1, style: 'dashed', opacity: 0.4, labelBackground: '#595959' },
  priceScale: { borderColor: LIGHT_THEME.borderColor, log: false, labelsVisible: true },
  panes: { separatorColor: LIGHT_THEME.borderColor },
  margins: { top: 10, bottom: 10, right: 10 },
  candles: { upColor: '#089981', downColor: '#f23645' },
};

/** 一份只在顶层多几个无关字段的 workspace 文档。 */
function workspaceOf(config: unknown): {
  version: number;
  layout: string;
  charts: Array<{ id: string; symbol: string; rendererConfig: unknown }>;
  ext: { 'other-plugin': { keep: boolean } };
} {
  return {
    version: 1,
    layout: '1',
    charts: [{ id: 'c1', symbol: 'BINANCE:BTCUSDT', rendererConfig: config }],
    ext: { 'other-plugin': { keep: true } },
  };
}

describe('主题快照', () => {
  it('旧主题的完整配置会把颜色钉死;摘掉快照后同一张图回到当前主题', () => {
    // 构造时 Vela 的主题是深色(NativeRenderer 的种子主题)。真实场景里这个种子
    // 来自宿主主题,而下面这份持久化配置来自亮色时期。
    const pinned = new NativeRenderer();
    pinned.applyConfig(LIGHT_SNAPSHOT);
    const pinnedConfig = pinned.getConfig();
    expect(pinnedConfig.layout.background).toBe(LIGHT_THEME.background);
    expect(pinnedConfig.layout.textColor).toBe(LIGHT_THEME.textColor);
    expect(pinnedConfig.grid.vertLines.color).toBe(LIGHT_THEME.gridColor);

    // 同一个深色主题,这次喂的是摘掉快照的配置:每个主题色都回到深色。
    const follows = new NativeRenderer();
    follows.applyConfig(stripThemeEchoes(LIGHT_SNAPSHOT));
    const config = follows.getConfig();
    expect(config.layout.background).toBe(DARK_THEME.background);
    expect(config.layout.textColor).toBe(DARK_THEME.textColor);
    expect(config.grid.vertLines.color).toBe(DARK_THEME.gridColor);
    expect(config.grid.horzLines.color).toBe(DARK_THEME.gridColor);
    expect(config.priceScale.borderColor).toBe(DARK_THEME.borderColor);
    expect(config.panes.separatorColor).toBe(DARK_THEME.borderColor);
  });

  it('只摘主题快照,用户定制原样保留', () => {
    const custom = {
      ...LIGHT_SNAPSHOT,
      layout: { ...LIGHT_SNAPSHOT.layout, background: '#101010', fontSize: 14 },
      grid: { vertLines: { visible: false, color: '#333333' }, horzLines: LIGHT_SNAPSHOT.grid.horzLines },
      candles: { upColor: '#00ff00', downColor: '#ff0000' },
    };
    const stripped = stripThemeEchoes(custom) as Record<string, unknown>;
    const layout = stripped['layout'] as Record<string, unknown>;
    const grid = stripped['grid'] as { vertLines: Record<string, unknown> };
    expect(layout['background']).toBe('#101010');
    expect(layout['fontSize']).toBe(14);
    // 文字色仍是快照(等于亮色主题),摘掉;字体保留。
    expect(layout['textColor']).toBeUndefined();
    expect(layout['fontFamily']).toBe('sans-serif');
    // 用户改过的网格色保留,没改过的摘掉;可见性开关一律保留。
    expect(grid.vertLines['color']).toBe('#333333');
    expect(grid.vertLines['visible']).toBe(false);
    expect((stripped['grid'] as { horzLines: Record<string, unknown> }).horzLines['color']).toBeUndefined();
    expect((stripped['grid'] as { horzLines: Record<string, unknown> }).horzLines['visible']).toBe(false);
    expect(stripped['candles']).toEqual({ upColor: '#00ff00', downColor: '#ff0000' });
    // 与主题无关的块一个字段都不能少。
    expect(stripped['crosshair']).toEqual(custom.crosshair);
    expect(stripped['margins']).toEqual(custom.margins);
  });

  it('涨跌色快照也摘掉:切「绿涨红跌」后旧图不会钉回上一套配色', () => {
    const config = {
      ...LIGHT_SNAPSHOT,
      candles: { upColor: '#f6465d', downColor: '#0ecb81', bodyVisible: true },
      bars: { upColor: '#0ecb81', downColor: '#f6465d' },
      columns: { upColor: '#f6465d', downColor: '#0ecb81' },
    };
    const stripped = stripThemeEchoes(config) as Record<string, unknown>;
    // 颜色摘掉,同组的其它开关保留;整组只剩颜色时整组消失。
    expect(stripped['candles']).toEqual({ bodyVisible: true });
    expect(stripped['bars']).toBeUndefined();
    expect(stripped['columns']).toBeUndefined();
    // 用户自己挑的颜色不动(上面「用户定制原样保留」已经钉住)。
  });

  it('摘快照不就地改输入', () => {
    const before = JSON.stringify(LIGHT_SNAPSHOT);
    stripThemeEchoes(LIGHT_SNAPSHOT);
    expect(JSON.stringify(LIGHT_SNAPSHOT)).toBe(before);
  });

  it('非对象原样返回', () => {
    expect(stripThemeEchoes(undefined)).toBeUndefined();
    expect(stripThemeEchoes(null)).toBeNull();
    expect(stripThemeEchoes('light')).toBe('light');
    expect(stripThemeEchoes([1, 2])).toEqual([1, 2]);
  });
});

describe('workspace 文档', () => {
  it('只动 charts[].rendererConfig,别的字段与未改动的单元格原样保留', () => {
    const untouched = { id: 'c2', symbol: 'ETHUSDT' };
    const state = {
      ...workspaceOf(LIGHT_SNAPSHOT),
      charts: [
        { id: 'c1', rendererConfig: LIGHT_SNAPSHOT },
        untouched,
      ],
    };
    const stripped = stripWorkspaceThemeEchoes(state) as {
      charts: Array<Record<string, unknown>>;
      ext: unknown;
    };
    const config = stripped.charts[0]!['rendererConfig'] as Record<string, unknown>;
    expect((config['layout'] as Record<string, unknown>)['background']).toBeUndefined();
    // 没有外观配置的单元保持同一个引用 —— 不该被无意义地拷贝。
    expect(stripped.charts[1]).toBe(untouched);
    expect(stripped.ext).toBe((state as { ext: unknown }).ext);
  });

  it('没有 charts 的文档保持同一个对象', () => {
    const state = { version: 1, layout: '1', charts: [] };
    expect(stripWorkspaceThemeEchoes(state)).toBe(state);
    expect(stripWorkspaceThemeEchoes({ version: 1 })).toEqual({ version: 1 });
  });

  it('编码后的 JSON:正常时是字符串,坏 JSON 与无快照时原样返回', () => {
    const raw = JSON.stringify(workspaceOf(LIGHT_SNAPSHOT));
    const normalized = workspaceThemeNeutralJson(raw);
    expect(typeof normalized).toBe('string');
    expect(JSON.parse(normalized)).not.toEqual(JSON.parse(raw));

    expect(workspaceThemeNeutralJson('{oops')).toBe('{oops');
    const clean = JSON.stringify({ version: 1, charts: [{ id: 'c1' }] });
    expect(workspaceThemeNeutralJson(clean)).toBe(clean);
  });
});
