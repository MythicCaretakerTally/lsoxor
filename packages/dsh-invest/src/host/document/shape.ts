// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `chart.json` 的读取校验。
 *
 * 为什么校验写在 host 侧、而不放进 `shared/document.ts` 的类型里:文件是用户数据,
 * 可能是手改过的、被别的版本写过的、被截断过的。类型在运行时不存在,所以"读到的东西
 * 形状对不对"只能由一段能跑、能被测的代码回答。浏览器半不重述这套校验 —— 它拿到的是
 * 已经验过的文档。
 *
 * 两条刻意的选择:
 *  1. **未知字段透传**。每一层都用 `{ ...源对象, 已验字段 }` 重建,而不是逐字段挑。
 *     只挑已知字段会让"读到新版本文件再保存"静默丢掉新字段。
 *  2. **版本不认 → `not-implemented`,不是 `malformed-source`**。前者说"文件是好的,
 *     是我不认识",后者说"文件坏了"。混在一起会让调用方在版本太新时误走备份分支,
 *     把一份完好的文件当成损坏文件绕过。
 *
 * @module dsh-invest/host/document/shape
 */

import { viewIsUsable } from '../../shared/timeframe.ts';
import type {
  ChartDocument,
  ChartInstrument,
  ChartOrigin,
  ChartView,
  Drawing,
  DrawingPoint,
  Report,
  ReportMode,
  ReportSource,
  Study,
} from '../../shared/document.ts';

/** 解析结果。`not-implemented` 与 `malformed-source` 必须由调用方分开处理。 */
export type DocumentParseResult =
  | { ok: true; doc: ChartDocument }
  | { ok: false; code: 'malformed-source' | 'not-implemented'; message: string };

/** 一个字段的校验结果。 */
type Checked<T> = { ok: true; value: T } | { ok: false; message: string };

const malformed = (message: string): { ok: false; message: string } => ({ ok: false, message });

/** 只有普通对象(`{}`)才算对象:数组和 null 都不是。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function objectOf(value: unknown, path: string): Checked<Record<string, unknown>> {
  return isRecord(value) ? { ok: true, value } : malformed(`${path} 必须是对象`);
}

function arrayOf(value: unknown, path: string): Checked<readonly unknown[]> {
  return Array.isArray(value) ? { ok: true, value } : malformed(`${path} 必须是数组`);
}

/** 必填字符串:类型对且非空(空串的 id / 语言没有意义,查不到也删不掉)。 */
function requiredText(value: unknown, path: string): Checked<string> {
  return typeof value === 'string' && value !== ''
    ? { ok: true, value }
    : malformed(`${path} 必须是非空字符串`);
}

/** 可空字符串:类型必须对,但允许空(标题可以先空着)。 */
function optionalText(value: unknown, path: string): Checked<string> {
  return typeof value === 'string' ? { ok: true, value } : malformed(`${path} 必须是字符串`);
}

/** 有限数:`NaN`/`±Infinity` 会让后续任何坐标计算悄悄变成 `NaN`。 */
function finiteNumber(value: unknown, path: string): Checked<number> {
  return typeof value === 'number' && Number.isFinite(value)
    ? { ok: true, value }
    : malformed(`${path} 必须是有限数`);
}

/** 非负整数(行数、revision 这类计数)。 */
function countNumber(value: unknown, path: string): Checked<number> {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && value >= 0
    ? { ok: true, value }
    : malformed(`${path} 必须是非负整数`);
}

function booleanOf(value: unknown, path: string): Checked<boolean> {
  return typeof value === 'boolean' ? { ok: true, value } : malformed(`${path} 必须是布尔值`);
}

function parseView(raw: unknown, timeframe: string): Checked<ChartView> {
  const object = objectOf(raw, 'view');
  if (!object.ok) return object;
  const from = finiteNumber(object.value.from, 'view.from');
  if (!from.ok) return from;
  const to = finiteNumber(object.value.to, 'view.to');
  if (!to.ok) return to;
  // 一根 bar / 空视窗曾经被写进 chart.json,恢复时会把整张图压成一根。旧文件
  // 读到这种值时归零,让界面回到默认的完整历史;下一次提交会写回可用值。
  if (!viewIsUsable({ from: from.value, to: to.value }, timeframe)) {
    return { ok: true, value: { ...object.value, from: 0, to: 0 } };
  }
  return { ok: true, value: { ...object.value, from: from.value, to: to.value } };
}

function parseStudy(raw: unknown, path: string): Checked<Study> {
  const object = objectOf(raw, path);
  if (!object.ok) return object;
  const value = object.value;
  const id = requiredText(value.id, `${path}.id`);
  if (!id.ok) return id;
  const language = requiredText(value.language, `${path}.language`);
  if (!language.ok) return language;
  const title = optionalText(value.title, `${path}.title`);
  if (!title.ok) return title;
  const source = value.source === undefined
    ? { ok: true as const, value: '' }
    : optionalText(value.source, `${path}.source`);
  if (!source.ok) return source;
  const nativeType = value.nativeType === undefined
    ? { ok: true as const, value: '' }
    : optionalText(value.nativeType, `${path}.nativeType`);
  if (!nativeType.ok) return nativeType;
  const visible = booleanOf(value.visible, `${path}.visible`);
  if (!visible.ok) return visible;
  let inputs: Record<string, unknown> | undefined;
  if (value.inputs !== undefined) {
    const checked = objectOf(value.inputs, `${path}.inputs`);
    if (!checked.ok) return checked;
    inputs = checked.value;
  }
  return {
    ok: true,
    value: {
      ...value,
      id: id.value,
      language: language.value,
      title: title.value,
      visible: visible.value,
      ...(source.value === '' ? {} : { source: source.value }),
      ...(nativeType.value === '' ? {} : { nativeType: nativeType.value }),
      ...(inputs === undefined ? {} : { inputs }),
    },
  };
}

function parsePoint(raw: unknown, path: string): Checked<DrawingPoint> {
  const object = objectOf(raw, path);
  if (!object.ok) return object;
  const time = finiteNumber(object.value.time, `${path}.time`);
  if (!time.ok) return time;
  const price = finiteNumber(object.value.price, `${path}.price`);
  if (!price.ok) return price;
  return { ok: true, value: { ...object.value, time: time.value, price: price.value } };
}

function parseDrawing(raw: unknown, path: string): Checked<Drawing> {
  const object = objectOf(raw, path);
  if (!object.ok) return object;
  const value = object.value;
  const id = requiredText(value.id, `${path}.id`);
  if (!id.ok) return id;
  const type = requiredText(value.type, `${path}.type`);
  if (!type.ok) return type;
  const rawPoints = arrayOf(value.points, `${path}.points`);
  if (!rawPoints.ok) return rawPoints;
  const points: DrawingPoint[] = [];
  for (let index = 0; index < rawPoints.value.length; index += 1) {
    const point = parsePoint(rawPoints.value[index], `${path}.points[${index}]`);
    if (!point.ok) return point;
    points.push(point.value);
  }
  let style: { color?: string } | undefined;
  if (value.style !== undefined) {
    const checked = objectOf(value.style, `${path}.style`);
    if (!checked.ok) return checked;
    if (checked.value.color !== undefined) {
      const color = optionalText(checked.value.color, `${path}.style.color`);
      if (!color.ok) return color;
      style = { ...checked.value, color: color.value };
    } else {
      style = checked.value;
    }
  }
  let label: string | undefined;
  if (value.label !== undefined) {
    const checked = optionalText(value.label, `${path}.label`);
    if (!checked.ok) return checked;
    label = checked.value;
  }
  return {
    ok: true,
    value: {
      ...value,
      id: id.value,
      type: type.value,
      points,
      ...(style === undefined ? {} : { style }),
      ...(label === undefined ? {} : { label }),
    },
  };
}

function parseReportSource(raw: unknown, path: string): Checked<ReportSource> {
  const object = objectOf(raw, path);
  if (!object.ok) return object;
  const value = object.value;
  const file = requiredText(value.file, `${path}.file`);
  if (!file.ok) return file;
  const rows = countNumber(value.rows, `${path}.rows`);
  if (!rows.ok) return rows;
  const from = finiteNumber(value.from, `${path}.from`);
  if (!from.ok) return from;
  const to = finiteNumber(value.to, `${path}.to`);
  if (!to.ok) return to;
  return {
    ok: true,
    value: { ...value, file: file.value, rows: rows.value, from: from.value, to: to.value },
  };
}

function parseReport(raw: unknown, path: string): Checked<Report> {
  const object = objectOf(raw, path);
  if (!object.ok) return object;
  const value = object.value;
  const id = requiredText(value.id, `${path}.id`);
  if (!id.ok) return id;
  const name = optionalText(value.name, `${path}.name`);
  if (!name.ok) return name;
  let studyId: string | undefined;
  if (value.studyId !== undefined) {
    const checked = optionalText(value.studyId, `${path}.studyId`);
    if (!checked.ok) return checked;
    studyId = checked.value;
  }
  const scriptHash = requiredText(value.scriptHash, `${path}.scriptHash`);
  if (!scriptHash.ok) return scriptHash;
  const source = parseReportSource(value.source, `${path}.source`);
  if (!source.ok) return source;
  const rawMetrics = objectOf(value.metrics, `${path}.metrics`);
  if (!rawMetrics.ok) return rawMetrics;
  const metrics: Record<string, number> = {};
  for (const [key, metric] of Object.entries(rawMetrics.value)) {
    const checked = finiteNumber(metric, `${path}.metrics.${key}`);
    if (!checked.ok) return checked;
    metrics[key] = checked.value;
  }
  const modeOf = value.mode;
  if (modeOf !== undefined && modeOf !== 'signal' && modeOf !== 'strategy') {
    return malformed(`${path}.mode 只能是 signal 或 strategy`);
  }
  const mode = modeOf as ReportMode | undefined;
  let createdAt: number | undefined;
  if (value.createdAt !== undefined) {
    const checked = finiteNumber(value.createdAt, `${path}.createdAt`);
    if (!checked.ok) return checked;
    createdAt = checked.value;
  }
  return {
    ok: true,
    value: {
      ...value,
      id: id.value,
      name: name.value,
      ...(studyId === undefined ? {} : { studyId }),
      scriptHash: scriptHash.value,
      source: source.value,
      metrics,
      ...(mode === undefined ? {} : { mode }),
      ...(createdAt === undefined ? {} : { createdAt }),
    },
  };
}

/** 校验一个数组字段,逐项走 `parse`。 */
function parseArray<T>(
  raw: unknown,
  path: string,
  parse: (item: unknown, itemPath: string) => Checked<T>,
): Checked<T[]> {
  const array = arrayOf(raw, path);
  if (!array.ok) return array;
  const out: T[] = [];
  for (let index = 0; index < array.value.length; index += 1) {
    const item = parse(array.value[index], `${path}[${index}]`);
    if (!item.ok) return item;
    out.push(item.value);
  }
  return { ok: true, value: out };
}

/** 来源记录：两段字符串字段都可缺席，但 `kind`/`importedAt`/`appliedRevision` 必填。 */
function parseOrigin(raw: unknown, path: string): Checked<ChartOrigin> {
  const record = objectOf(raw, path);
  if (!record.ok) return record;
  const kind = record.value.kind;
  if (kind !== 'file' && kind !== 'cloud') {
    return malformed(`${path}.kind 必须是 file 或 cloud`);
  }
  const importedAt = countNumber(record.value.importedAt, `${path}.importedAt`);
  if (!importedAt.ok) return importedAt;
  const appliedRevision = countNumber(record.value.appliedRevision, `${path}.appliedRevision`);
  if (!appliedRevision.ok) return appliedRevision;
  const out: ChartOrigin = { ...record.value, kind, importedAt: importedAt.value, appliedRevision: appliedRevision.value };
  for (const key of ['id', 'version', 'author', 'url', 'sourceName'] as const) {
    if (out[key] === undefined) continue;
    const text = optionalText(out[key], `${path}.${key}`);
    if (!text.ok) return text;
    out[key] = text.value;
  }
  if (record.value.upstream !== undefined) {
    const upstream = objectOf(record.value.upstream, `${path}.upstream`);
    if (!upstream.ok) return upstream;
    if (upstream.value.kind !== 'cloud') {
      return malformed(`${path}.upstream.kind 必须是 cloud`);
    }
    const nested: NonNullable<ChartOrigin['upstream']> = { ...upstream.value, kind: 'cloud' };
    for (const key of ['id', 'version', 'author', 'url'] as const) {
      if (nested[key] === undefined) continue;
      const text = optionalText(nested[key], `${path}.upstream.${key}`);
      if (!text.ok) return text;
      nested[key] = text.value;
    }
    out.upstream = nested;
  }
  return { ok: true, value: out };
}

/**
 * 解析结构化标的。
 *
 * `market`/`type`/`name` 是可选项：单市场 venue 没有市场键，目录行也可能不给
 * 资产类别或名字。`venue`/`ticker` 是身份，缺一不可。
 * @param raw - 文档里的 `instrument`。
 * @returns 校验后的标的。
 */
function parseChartInstrument(raw: unknown): Checked<ChartInstrument> {
  const record = objectOf(raw, 'instrument');
  if (!record.ok) return record;
  const venue = requiredText(record.value.venue, 'instrument.venue');
  if (!venue.ok) return venue;
  const ticker = requiredText(record.value.ticker, 'instrument.ticker');
  if (!ticker.ok) return ticker;
  const out: Record<string, unknown> = { ...record.value, venue: venue.value, ticker: ticker.value };
  for (const key of ['market', 'type', 'assetClass', 'region', 'name'] as const) {
    if (out[key] === undefined) continue;
    const text = optionalText(out[key], `instrument.${key}`);
    if (!text.ok) return text;
    if (text.value === '') delete out[key];
    else out[key] = text.value;
  }
  return { ok: true, value: out as unknown as ChartInstrument };
}

/**
 * 读多 cell 的结构化标的表。
 *
 * 键是 Vela cell id。单个条目坏掉时跳过它，不拖垮整份文档：那一格退回按串迁移，
 * 其余格仍然有结构可用。
 * @param raw - `workspaceInstruments` 字段。
 * @returns cell id → 标的；没有该字段时 undefined。
 */
function parseWorkspaceInstruments(raw: unknown): Record<string, ChartInstrument> | undefined {
  if (!isRecord(raw)) return undefined;
  const out: Record<string, ChartInstrument> = {};
  for (const [cellId, value] of Object.entries(raw)) {
    const key = cellId.trim();
    if (key === '') continue;
    const parsed = parseChartInstrument(value);
    if (parsed.ok) out[key] = parsed.value;
  }
  return out;
}

/**
 * 把任意 JSON 值读成 `ChartDocument`。
 * @param raw - `JSON.parse` 的结果(或任何值 —— 调用方不必先自证输入)。
 * @returns 成功时给文档;失败时给封闭的失败码与可读的消息。
 */
export function parseDocument(raw: unknown): DocumentParseResult {
  if (!isRecord(raw)) {
    return { ok: false, code: 'malformed-source', message: '文档必须是 JSON 对象' };
  }
  const version = raw.schemaVersion;
  if (typeof version !== 'number' || !Number.isFinite(version)) {
    return { ok: false, code: 'malformed-source', message: 'schemaVersion 缺失或不是数字' };
  }
  if (version !== 1 && version !== 2) {
    return { ok: false, code: 'not-implemented', message: `不认识的 schemaVersion:${version}` };
  }
  const revision = countNumber(raw.revision, 'revision');
  if (!revision.ok) return { ok: false, code: 'malformed-source', message: revision.message };
  const instrument = parseChartInstrument(raw.instrument);
  if (!instrument.ok) return { ok: false, code: 'malformed-source', message: instrument.message };
  const timeframe = requiredText(raw.timeframe, 'timeframe');
  if (!timeframe.ok) return { ok: false, code: 'malformed-source', message: timeframe.message };
  const view = parseView(raw.view, timeframe.value);
  if (!view.ok) return { ok: false, code: 'malformed-source', message: view.message };
  const studies = parseArray<Study>(raw.studies, 'studies', parseStudy);
  if (!studies.ok) return { ok: false, code: 'malformed-source', message: studies.message };
  const drawings = parseArray<Drawing>(raw.drawings, 'drawings', parseDrawing);
  if (!drawings.ok) return { ok: false, code: 'malformed-source', message: drawings.message };
  const reports = parseArray<Report>(raw.reports, 'reports', parseReport);
  if (!reports.ok) return { ok: false, code: 'malformed-source', message: reports.message };
  const workspaceInstruments = parseWorkspaceInstruments(raw.workspaceInstruments);
  let name: string | undefined;
  if (raw.name !== undefined) {
    const parsed = optionalText(raw.name, 'name');
    if (!parsed.ok) return { ok: false, code: 'malformed-source', message: parsed.message };
    name = parsed.value;
  }
  let origin: ChartOrigin | undefined;
  if (raw.origin !== undefined) {
    const parsed = parseOrigin(raw.origin, 'origin');
    if (!parsed.ok) return { ok: false, code: 'malformed-source', message: parsed.message };
    origin = parsed.value;
  }
  /*
   * v1 文件多一个派生的 `symbol`；读入时丢掉，下一次提交就写成 v2。
   * 其余未知字段仍然透传（文件头那条约定）。
   */
  const passthrough = { ...raw };
  delete passthrough['symbol'];
  return {
    ok: true,
    doc: {
      // 先摊开未知字段,再用已验字段覆盖:顺序反过来会让未知字段盖掉校验结果。
      ...passthrough,
      schemaVersion: 2,
      revision: revision.value,
      instrument: instrument.value,
      ...(workspaceInstruments === undefined ? {} : { workspaceInstruments }),
      timeframe: timeframe.value,
      view: view.value,
      studies: studies.value,
      drawings: drawings.value,
      reports: reports.value,
      ...(name === undefined ? {} : { name }),
      ...(origin === undefined ? {} : { origin }),
    },
  };
}
