// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * openmarket 风格的分割预设。
 *
 * 这里只描述 geometry,不碰 cell 生命周期;`layoutForGrid` 生成规则网格,
 * 非矩形变体用 `grid-template-areas` 注册。
 *
 * @module dsh-invest/client/chart/layout-presets
 */
import { layoutForGrid, registerLayout, type LayoutDefinition } from '@luxalgo/vela/workspace';

/** 一格宽度/高度相等。 */
function equalTracks(count: number): number[] {
  return Array.from({ length: count }, () => 1);
}

/** 给规则网格生成 preview 用的 area 行。 */
function gridAreas(rows: number, cols: number): string[] {
  return Array.from({ length: rows }, (_row, row) =>
    Array.from({ length: cols }, (_col, col) => `r${row}c${col}`).join(' '),
  );
}

/** 从 area 文本里按出现顺序收集 area 名。 */
function areaNames(areas: readonly string[]): string[] {
  const names: string[] = [];
  for (const row of areas) {
    for (const name of row.split(/\s+/)) {
      if (name !== '' && name !== '.' && !names.includes(name)) names.push(name);
    }
  }
  return names;
}

/** 一个预设。 */
export interface LayoutPreset {
  readonly id: string;
  readonly label: string;
  readonly rows: number;
  readonly cols: number;
  /** 预览和自定义布局的实际 area 文本。 */
  readonly areas: string[];
  /** 需要注册的非规则布局。 */
  readonly custom: boolean;
}

/** 一个分组(参考图的 SPLITS 1/2/.../16)。 */
export interface LayoutSection {
  readonly label: string;
  readonly presets: readonly LayoutPreset[];
}

/** 规则网格。 */
function grid(id: string, label: string, rows: number, cols: number): LayoutPreset {
  return { id, label, rows, cols, areas: gridAreas(rows, cols), custom: false };
}

/** 非矩形变体。 */
function variant(id: string, label: string, rows: number, cols: number, areas: string[]): LayoutPreset {
  return { id, label, rows, cols, areas, custom: true };
}

/** 参考图的 SPLITS 分组。 */
export const LAYOUT_SECTIONS: readonly LayoutSection[] = [
  { label: '1', presets: [grid('1', '1', 1, 1)] },
  { label: '2', presets: [grid('2h', '2', 1, 2), grid('2v', '2', 2, 1)] },
  {
    label: '3',
    presets: [
      grid('g1x3', '3', 1, 3),
      grid('g3x1', '3', 3, 1),
      variant('dsh-3a', '3', 2, 2, ['a a', 'b c']),
      variant('dsh-3b', '3', 2, 2, ['a b', 'a c']),
      variant('dsh-3c', '3', 2, 2, ['a b', 'c c']),
      variant('dsh-3d', '3', 2, 3, ['a a b', 'c c c']),
    ],
  },
  {
    label: '4',
    presets: [
      grid('g2x2', '4', 2, 2),
      grid('g1x4', '4', 1, 4),
      grid('g4x1', '4', 4, 1),
      variant('dsh-4a', '4', 2, 3, ['a a b', 'c d d']),
    ],
  },
  {
    label: '5',
    presets: [
      variant('dsh-5', '5', 2, 3, ['a a b', 'c d e']),
      variant('dsh-5b', '5', 3, 2, ['a a', 'b c', 'd e']),
      variant('dsh-5c', '5', 2, 3, ['a b c', 'd d e']),
    ],
  },
  { label: '6', presets: [grid('g2x3', '6', 2, 3), grid('g3x2', '6', 3, 2)] },
  { label: '8', presets: [grid('g2x4', '8', 2, 4), grid('g4x2', '8', 4, 2)] },
  { label: '9', presets: [grid('g3x3', '9', 3, 3)] },
  { label: '12', presets: [grid('g3x4', '12', 3, 4), grid('g4x3', '12', 4, 3)] },
  { label: '16', presets: [grid('g4x4', '16', 4, 4)] },
];

/** 从面积文本构造 Vela 布局。 */
export function definitionOf(preset: LayoutPreset): LayoutDefinition {
  if (!preset.custom) return layoutForGrid(preset.rows, preset.cols);
  const names = areaNames(preset.areas);
  return {
    id: preset.id,
    label: preset.label,
    cols: equalTracks(preset.cols),
    rows: equalTracks(preset.rows),
    areas: [...preset.areas],
    cells: names.map((area, index) => ({ id: `c${index + 1}`, area })),
  };
}

/** 注册所有非规则布局;重复调用是幂等的。 */
export function registerLayoutPresets(): void {
  for (const section of LAYOUT_SECTIONS) {
    for (const preset of section.presets) {
      if (preset.custom) registerLayout(definitionOf(preset));
    }
  }
}

/** 自定义 4×4 选择得到一份布局定义;按选中区域裁掉空行/空列。 */
export function customLayout(selected: readonly string[]): LayoutDefinition {
  const cells = selected
    .map((key) => {
      const [row = '0', col = '0'] = key.split('-');
      return { row: Number(row), col: Number(col) };
    })
    .filter((cell) => Number.isInteger(cell.row) && Number.isInteger(cell.col))
    .sort((a, b) => (a.row - b.row) || (a.col - b.col));
  if (cells.length === 0) throw new Error('custom layout needs at least one cell');
  const minRow = Math.min(...cells.map((cell) => cell.row));
  const maxRow = Math.max(...cells.map((cell) => cell.row));
  const minCol = Math.min(...cells.map((cell) => cell.col));
  const maxCol = Math.max(...cells.map((cell) => cell.col));
  const chosen = new Set(cells.map((cell) => `${cell.row - minRow}-${cell.col - minCol}`));
  const rows = maxRow - minRow + 1;
  const cols = maxCol - minCol + 1;
  const areas = Array.from({ length: rows }, (_row, row) =>
    Array.from({ length: cols }, (_col, col) => (chosen.has(`${row}-${col}`) ? `r${row}c${col}` : '.')).join(' '),
  );
  const names = areaNames(areas);
  let mask = 0;
  for (const cell of cells) mask |= 1 << (cell.row * 4 + cell.col);
  return {
    id: `dsh-custom-${mask.toString(36)}`,
    label: String(names.length),
    cols: equalTracks(cols),
    rows: equalTracks(rows),
    areas,
    cells: names.map((area, index) => ({ id: `c${index + 1}`, area })),
  };
}
