// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import {
  filterEntries, familyOfType, nativeEntries, overlayOfType, POPULAR_TYPES,
} from '../../src/client/picker/catalog.ts';
import type { NativeIndicatorMeta } from 'dsh-invest/client/service';

const meta = (type: string, title = type): NativeIndicatorMeta => ({
  type, title, supported: true, present: false,
});

const catalog = [
  meta('moving-average', 'Moving Average'),
  meta('bollinger-bands', 'Bollinger Bands'),
  meta('rsi', 'Relative Strength Index'),
  meta('macd', 'MACD'),
  meta('average-true-range', 'Average True Range'),
  meta('vwap', 'VWAP'),
  meta('supertrend', 'Supertrend'),
  meta('stochastic', 'Stochastic'),
  meta('ichimoku-cloud', 'Ichimoku Cloud'),
  meta('keltner-channels', 'Keltner Channels'),
  meta('correlation-coefficient', 'Correlation Coefficient'),
];

describe('native 指标目录', () => {
  it('默认热门只列固定 10 条，顺序与常量一致', () => {
    const rows = filterEntries(nativeEntries(catalog, []), { tab: 'popular', query: '', families: new Set() });
    expect(rows.map((row) => row.type)).toEqual(POPULAR_TYPES);
  });

  it('已添加实例按 handle 计数，多实例显示计数', () => {
    const handles = [
      { id: 'h1', title: 'MA', nativeType: 'moving-average', visible: true, inputs: {} },
      { id: 'h2', title: 'MA', nativeType: 'moving-average', visible: true, inputs: {} },
    ];
    const row = nativeEntries(catalog, handles).find((entry) => entry.type === 'moving-average');
    expect(row?.presentCount).toBe(2);
  });

  it('分类取并集，未知 type 不丢', () => {
    const entries = nativeEntries([...catalog, meta('made-up', 'Made Up')], []);
    const rows = filterEntries(entries, {
      tab: 'all', query: '', families: new Set(['other']),
    });
    expect(rows.some((row) => row.type === 'made-up')).toBe(true);
  });

  it('搜索命中标题与 type；没有匹配时为空', () => {
    const entries = nativeEntries(catalog, []);
    expect(filterEntries(entries, { tab: 'all', query: 'macd', families: new Set() })[0]?.type).toBe('macd');
    expect(filterEntries(entries, { tab: 'all', query: 'zzzz', families: new Set() })).toEqual([]);
  });

  it('family / overlay 的兜底', () => {
    expect(familyOfType('bollinger-bands')).toBe('channel');
    expect(familyOfType('rsi')).toBe('momentum');
    expect(familyOfType('made-up')).toBe('other');
    expect(overlayOfType('rsi')).toBe(false);
    expect(overlayOfType('moving-average')).toBe(true);
  });
});
