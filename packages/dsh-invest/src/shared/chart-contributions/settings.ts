// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 图表类型设置行的 **DSL 镜像**。
 *
 * 形状与 Vela 0.10.8 的 `chart-types/registry.ts` 一致（八种 row kind、五种 inline
 * control、instances / subsections、`when` 条件），但类型由核心拥有：契约里不能
 * 出现 Vela 的类型，否则 Vela 一升级，所有子插件的编译期就一起坏。
 *
 * 校验是**整段**的：一处不合法就返回 `undefined`，由调用方告警并丢掉这一段，
 * 而不是让设置对话框在用户点开时炸。
 *
 * @module dsh-invest/shared/chart-contributions/settings
 */

/** 一条可见性条件：另一个 key 的当前值等于某值，或落在 `anyOf` 里。 */
export interface SettingsRowCondition {
  readonly key: string;
  readonly equals?: boolean | string | number;
  readonly anyOf?: readonly (boolean | string | number)[];
}

/** 一行（或一个控件）的可见性门。 */
export type SettingsRowWhen = SettingsRowCondition | readonly SettingsRowCondition[];

/** 一个内联色块。 */
export interface SettingsRowSwatch {
  readonly key: string;
  readonly label: string;
  readonly defval: string;
  readonly when?: SettingsRowWhen;
}

/** 一个内联线宽下拉（存 px）。 */
export interface SettingsRowWidth {
  readonly key: string;
  readonly label: string;
  readonly defval: number;
}

/** 一个内联数字输入。 */
export interface SettingsRowInlineNumber {
  readonly key: string;
  readonly label: string;
  readonly defval: number;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
}

/** 一个下拉选项：裸字符串，或 `[value, label]`。 */
export type SettingsSelectOption = string | readonly [value: string, label: string];

/** 行内的一个控件。 */
export type SettingsInlineControl =
  | { readonly kind: 'number'; readonly key: string; readonly label: string; readonly defval: number; readonly min?: number; readonly max?: number; readonly step?: number; readonly placeholder?: string; readonly when?: SettingsRowWhen }
  | { readonly kind: 'color'; readonly key: string; readonly label: string; readonly defval: string; readonly when?: SettingsRowWhen }
  | { readonly kind: 'width'; readonly key: string; readonly label: string; readonly defval: number; readonly when?: SettingsRowWhen }
  | { readonly kind: 'select'; readonly key: string; readonly label: string; readonly options: readonly SettingsSelectOption[]; readonly defval: string; readonly when?: SettingsRowWhen }
  | { readonly kind: 'hint'; readonly text: string };

/** 一行设置。`heading` / `header` 是标题，不存值。 */
export type SettingsRowDescriptor =
  | { readonly kind: 'heading'; readonly label: string; readonly when?: SettingsRowWhen }
  | { readonly kind: 'header'; readonly label: string; readonly when?: SettingsRowWhen }
  | { readonly kind: 'row'; readonly label: string; readonly toggle?: { readonly key: string; readonly defval: boolean }; readonly controls: readonly SettingsInlineControl[]; readonly when?: SettingsRowWhen }
  | { readonly kind: 'toggle'; readonly key: string; readonly label: string; readonly defval: boolean; readonly number?: SettingsRowInlineNumber; readonly colors?: readonly SettingsRowSwatch[]; readonly width?: SettingsRowWidth; readonly when?: SettingsRowWhen }
  | { readonly kind: 'number'; readonly key: string; readonly label: string; readonly defval: number; readonly min?: number; readonly max?: number; readonly step?: number; readonly when?: SettingsRowWhen }
  | { readonly kind: 'color'; readonly key: string; readonly label: string; readonly defval: string; readonly when?: SettingsRowWhen }
  | { readonly kind: 'select'; readonly key: string; readonly label: string; readonly options: readonly SettingsSelectOption[]; readonly defval: string; readonly when?: SettingsRowWhen }
  | { readonly kind: 'range'; readonly label: string; readonly minKey: string; readonly maxKey: string; readonly defval: number; readonly min?: number; readonly max?: number; readonly step?: number; readonly placeholder?: string; readonly when?: SettingsRowWhen };

/** 设置区里的一段重复块（实例条）。 */
export interface ChartTypeSettingsInstance {
  readonly label: string;
  readonly enableKey?: string;
  readonly rows: readonly SettingsRowDescriptor[];
}

/** 设置区下面的一个缩进子页。 */
export interface ChartTypeSettingsSubsection {
  readonly title: string;
  readonly rows: readonly SettingsRowDescriptor[];
  readonly enableKey?: string;
}

/** 一个图表类型的设置页。 */
export interface ChartTypeSettingsSection {
  readonly title: string;
  readonly rows?: readonly SettingsRowDescriptor[];
  readonly layout?: 'flat' | 'grouped';
  readonly instances?: readonly ChartTypeSettingsInstance[];
  readonly subsections?: readonly ChartTypeSettingsSubsection[];
  readonly visibility?: 'always' | 'active';
  readonly placement?: 'after-symbol' | 'end';
}

/** 一个键存的值的类型。 */
export interface SettingsValueKey {
  readonly key: string;
  readonly type: 'boolean' | 'number' | 'string';
}

/** 任意对象收窄。 */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 一个 `when` 列表里引用的 key。 */
function whenKeys(when: SettingsRowWhen, out: string[], conditions: SettingsRowCondition[]): void {
  const list = Array.isArray(when) ? when : [when as SettingsRowCondition];
  for (const condition of list) {
    conditions.push(condition);
    out.push(condition.key);
  }
}

/** 收集一行里的 value key、when 条件与内联控件。 */
function walkRow(
  row: SettingsRowDescriptor,
  keys: SettingsValueKey[],
  conditions: SettingsRowCondition[],
  referenced: string[],
): void {
  if (row.when !== undefined) whenKeys(row.when, referenced, conditions);
  switch (row.kind) {
    case 'heading':
    case 'header':
      return;
    case 'row': {
      if (row.toggle !== undefined) keys.push({ key: row.toggle.key, type: 'boolean' });
      for (const control of row.controls) {
        if (control.kind === 'hint') continue;
        if (control.when !== undefined) whenKeys(control.when, referenced, conditions);
        keys.push({
          key: control.key,
          type: control.kind === 'color' || control.kind === 'select' ? 'string' : 'number',
        });
      }
      return;
    }
    case 'toggle': {
      keys.push({ key: row.key, type: 'boolean' });
      if (row.number !== undefined) keys.push({ key: row.number.key, type: 'number' });
      for (const swatch of row.colors ?? []) {
        keys.push({ key: swatch.key, type: 'string' });
        if (swatch.when !== undefined) whenKeys(swatch.when, referenced, conditions);
      }
      if (row.width !== undefined) keys.push({ key: row.width.key, type: 'number' });
      return;
    }
    case 'number':
      keys.push({ key: row.key, type: 'number' });
      return;
    case 'color':
      keys.push({ key: row.key, type: 'string' });
      return;
    case 'select':
      keys.push({ key: row.key, type: 'string' });
      return;
    case 'range':
      keys.push({ key: row.minKey, type: 'number' }, { key: row.maxKey, type: 'number' });
  }
}

/** 一行里所有 defval 的类型都对吗。 */
function defvalsOk(row: SettingsRowDescriptor): boolean {
  const isNumber = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value);
  switch (row.kind) {
    case 'heading':
    case 'header':
      return true;
    case 'row':
      if (row.toggle !== undefined && (typeof row.toggle !== 'object' || typeof row.toggle.defval !== 'boolean')) return false;
      if (!Array.isArray(row.controls)) return false;
      return row.controls.every((control) => {
        if (control.kind === 'hint') return true;
        if (control.kind === 'color' || control.kind === 'select') return typeof control.defval === 'string';
        return isNumber(control.defval);
      });
    case 'toggle':
      if (typeof row.defval !== 'boolean') return false;
      if (row.number !== undefined && !isNumber(row.number.defval)) return false;
      if (row.width !== undefined && !isNumber(row.width.defval)) return false;
      if (row.colors !== undefined && !Array.isArray(row.colors)) return false;
      return (row.colors ?? []).every((swatch) => typeof swatch === 'object'
        && swatch !== null && typeof swatch.defval === 'string');
    case 'number':
      return isNumber(row.defval);
    case 'color':
      return typeof row.defval === 'string';
    case 'select':
      return typeof row.defval === 'string';
    case 'range':
      return isNumber(row.defval);
  }
}

/** 一段里的所有行（含 instances / subsections）。 */
function rowsOf(section: ChartTypeSettingsSection): readonly SettingsRowDescriptor[] {
  const rows: SettingsRowDescriptor[] = [...(section.rows ?? [])];
  for (const instance of section.instances ?? []) {
    if (typeof instance !== 'object' || instance === null || !Array.isArray(instance.rows)) {
      throw new Error('instance.rows 不是数组');
    }
    rows.push(...instance.rows);
  }
  for (const subsection of section.subsections ?? []) {
    if (typeof subsection !== 'object' || subsection === null || !Array.isArray(subsection.rows)) {
      throw new Error('subsection.rows 不是数组');
    }
    rows.push(...subsection.rows);
  }
  return rows;
}

/**
 * 校验一段设置区。
 * @param value - 插件交的任何东西。
 * @returns 合法时原样返回；任何一处不合法时 `undefined`。
 */
export function validateSettingsSection(value: unknown): ChartTypeSettingsSection | undefined {
  try {
    return validateSettingsSectionUnsafe(value);
  } catch {
    return undefined;
  }
}

/** 校验主体；任何形状异常都抛给外层折成 `undefined`。 */
function validateSettingsSectionUnsafe(value: unknown): ChartTypeSettingsSection | undefined {
  const section = asRecord(value);
  if (section === undefined || typeof section['title'] !== 'string') return undefined;
  if (section['rows'] !== undefined && !Array.isArray(section['rows'])) return undefined;
  if (section['instances'] !== undefined && !Array.isArray(section['instances'])) return undefined;
  if (section['subsections'] !== undefined && !Array.isArray(section['subsections'])) return undefined;

  const keys: SettingsValueKey[] = [];
  const conditions: SettingsRowCondition[] = [];
  const referenced: string[] = [];

  for (const row of rowsOf(section as unknown as ChartTypeSettingsSection)) {
    if (!defvalsOk(row)) return undefined;
    walkRow(row, keys, conditions, referenced);
  }

  const seen = new Set<string>();
  for (const key of keys) {
    if (key.key.trim() === '' || seen.has(key.key)) return undefined;
    seen.add(key.key);
  }
  for (const key of referenced) {
    if (!seen.has(key) && key !== '') {
      // 自引用也是合法的（一个 row 的 when 看自己的 toggle），但它必须先被声明。
      if (!seen.has(key)) return undefined;
    }
  }
  return section as unknown as ChartTypeSettingsSection;
}

/**
 * 一段设置区会存哪些 key（对话框播种与重置用）。
 * @param section - 已校验的设置区。
 * @returns 每个 key 的类型。
 */
export function settingsValueKeys(section: ChartTypeSettingsSection): SettingsValueKey[] {
  const keys: SettingsValueKey[] = [];
  for (const row of rowsOf(section)) walkRow(row, keys, [], []);
  return keys;
}
