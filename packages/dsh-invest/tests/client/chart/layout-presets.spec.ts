// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * openmarket 分割预设的几何。
 * @module tests/client/chart/layout-presets
 */
import { describe, expect, it } from 'vitest';
import {
  LAYOUT_SECTIONS,
  customLayout,
  definitionOf,
  registerLayoutPresets,
} from '../../../src/client/chart/layout-presets.ts';

describe('layout presets', () => {
  it('按参考图分组,非矩形变体有 area/cell', () => {
    expect(LAYOUT_SECTIONS.map((section) => section.label)).toEqual([
      '1', '2', '3', '4', '5', '6', '8', '9', '12', '16',
    ]);
    const total = LAYOUT_SECTIONS.reduce((sum, section) => sum + section.presets.length, 0);
    expect(total).toBe(24);
    const three = definitionOf(LAYOUT_SECTIONS[2]!.presets[2]!);
    expect(three.areas).toEqual(['a a', 'b c']);
    expect(three.cells).toHaveLength(3);
    const four = definitionOf(LAYOUT_SECTIONS[3]!.presets[0]!);
    expect(four.id).toBe('g2x2');
    expect(() => { registerLayoutPresets(); }).not.toThrow();
  });

  it('自定义 4×4 只保留选中格;至少一格', () => {
    const def = customLayout(['0-0', '0-1']);
    expect(def.cells).toHaveLength(2);
    expect(def.areas).toEqual(['r0c0 r0c1']);
    expect(def.rows).toHaveLength(1);
    expect(def.id).toMatch(/^dsh-custom-/);
  });
});
