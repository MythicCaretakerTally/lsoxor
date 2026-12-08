/**
 * 指标库索引的纯校验层。
 *
 * 索引是来源方给的 JSON；这里只做形状、版本与源码声明的校验，不碰网络、
 * 不读数据库。外置 Pine 的抓取与 sha256 校验在 `fetch.ts` 里完成。
 *
 * @module dsh-invest/host/indicator/schema
 */

import { createHash } from 'node:crypto';

/** 索引根字段的固定值。 */
export const INDICATOR_FORMAT = 'dsh-invest-indicators';
/** 当前支持的索引格式版本。 */
export const INDICATOR_FORMAT_VERSION = 1;
/** 官方源保留 slug。 */
export const OFFICIAL_SOURCE_SLUG = 'dsh-invest-official-indicators';
/** 「我的」保留 slug；M3 才会写入。 */
export const MY_SOURCE_SLUG = 'my';

/** 8 个分类，顺序与界面一致。 */
export const INDICATOR_FAMILIES = [
  'trend', 'channel', 'momentum', 'volatility', 'volume', 'statistics', 'cycle', 'other',
] as const;

/** 一个分类。 */
export type IndicatorFamily = (typeof INDICATOR_FAMILIES)[number];

/** 双语文本；两种语言都必填。 */
export interface LocalizedText {
  readonly zh: string;
  readonly en: string;
}

/** 一条输出。 */
export interface IndicatorPlot {
  readonly id: string;
  readonly title: LocalizedText;
}

/** 源码声明。 */
export type IndicatorSourceSpec =
  | { readonly type: 'inline'; readonly pine: string }
  | { readonly type: 'file'; readonly url: string; readonly sha256: string };

/** 校验后的索引条目；Pine 仍是声明，尚未读取。 */
export interface ParsedIndicator {
  readonly key: string;
  readonly title: LocalizedText;
  readonly description: LocalizedText;
  readonly family: IndicatorFamily;
  readonly overlay: boolean;
  readonly plots: readonly IndicatorPlot[];
  readonly version: string;
  readonly publishedAt?: string;
  readonly author?: string;
  readonly license?: string;
  readonly tags?: readonly string[];
  readonly source: IndicatorSourceSpec;
}

/** 校验后的索引文档。 */
export interface ParsedIndex {
  readonly format: typeof INDICATOR_FORMAT;
  readonly formatVersion: typeof INDICATOR_FORMAT_VERSION;
  readonly slug: string;
  readonly version: string;
  readonly revision: number;
  readonly title: LocalizedText;
  readonly description: LocalizedText;
  readonly homepage?: string;
  readonly repository?: string;
  readonly author?: string;
  readonly license?: string;
  readonly publishedAt?: string;
  readonly minHostVersion?: string;
  readonly indicators: readonly ParsedIndicator[];
  /** 原始索引字节的 SHA-256。 */
  readonly indexHash: string;
  /** 索引原始 JSON，用于 revision 快照。 */
  readonly raw: string;
}

/** 校验选项。 */
export interface ParseIndexOptions {
  /** 原始索引 URL / 文件路径；只用于诊断。 */
  readonly base?: string;
  /** 原始字节的 SHA-256；缺省按 `raw` 重新计算。 */
  readonly indexHash?: string;
  /** 允许官方保留 slug（官方源导入时为 true）。 */
  readonly allowOfficialSlug?: boolean;
}

/** 索引上限。 */
export const INDEX_LIMITS = {
  indexBytes: 8 * 1024 * 1024,
  indicators: 500,
  pineBytes: 200 * 1024,
} as const;

/** 索引校验失败；reason 直接给界面读。 */
export class IndicatorIndexError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IndicatorIndexError';
  }
}

/** 算一个字节串或字符串的 sha256。 */
export function sha256Hex(value: Uint8Array | string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** 普通对象（数组与 null 不算）。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 必填字符串。 */
function stringOf(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new IndicatorIndexError(`${field} 必须是非空字符串`);
  }
  return value.trim();
}

/** 可选字符串。 */
function optionalString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new IndicatorIndexError(`${field} 必须是字符串`);
  return value.trim();
}

/** 双语文本。 */
function localizedOf(value: unknown, field: string): LocalizedText {
  const object = recordOf(value);
  if (object === undefined) throw new IndicatorIndexError(`${field} 必须是 { zh, en }`);
  return {
    zh: stringOf(object['zh'], `${field}.zh`),
    en: stringOf(object['en'], `${field}.en`),
  };
}

/** SemVer（允许预发布与构建号）。 */
function semverOf(value: unknown, field: string): string {
  const text = stringOf(value, field);
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(text)) {
    throw new IndicatorIndexError(`${field} 不是 SemVer`);
  }
  return text;
}

/** 正整数。 */
function positiveIntOf(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new IndicatorIndexError(`${field} 必须是正整数`);
  }
  return value;
}

/** 来源 slug：小写字母开头，只含小写字母、数字与连字符。 */
function slugOf(value: unknown, field: string): string {
  const text = stringOf(value, field);
  if (!/^[a-z][a-z0-9-]{1,63}$/.test(text)) {
    throw new IndicatorIndexError(`${field} 必须匹配 ^[a-z][a-z0-9-]{1,63}$`);
  }
  return text;
}

/** 条目 key：来源内稳定、可读；不允许路径穿越。 */
function keyOf(value: unknown): string {
  const text = stringOf(value, 'indicators[].key');
  if (text.length > 200 || text.startsWith('/') || text.includes('..')) {
    throw new IndicatorIndexError('indicators[].key 必须以来源内相对 key 书写');
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(text)) {
    throw new IndicatorIndexError('indicators[].key 含有不支持的字符');
  }
  return text;
}

/** 分类。 */
function familyOf(value: unknown): IndicatorFamily {
  if (typeof value !== 'string' || !(INDICATOR_FAMILIES as readonly string[]).includes(value)) {
    throw new IndicatorIndexError(`family 必须是 ${INDICATOR_FAMILIES.join(' / ')}`);
  }
  return value as IndicatorFamily;
}

/** plots 1–32 项。 */
function plotsOf(value: unknown): readonly IndicatorPlot[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 32) {
    throw new IndicatorIndexError('plots 必须有 1–32 项');
  }
  const ids = new Set<string>();
  return value.map((entry, index) => {
    const object = recordOf(entry);
    if (object === undefined) throw new IndicatorIndexError(`plots[${index}] 必须是对象`);
    const id = stringOf(object['id'], `plots[${index}].id`);
    if (ids.has(id)) throw new IndicatorIndexError(`plots[${index}].id 重复:${id}`);
    ids.add(id);
    return { id, title: localizedOf(object['title'], `plots[${index}].title`) };
  });
}

/** 源码声明。 */
function sourceOf(value: unknown, index: number): IndicatorSourceSpec {
  const object = recordOf(value);
  if (object === undefined) throw new IndicatorIndexError(`indicators[${index}].source 必须是对象`);
  if (object['type'] === 'inline') {
    const pine = stringOf(object['pine'], `indicators[${index}].source.pine`);
    if (Buffer.byteLength(pine, 'utf8') > INDEX_LIMITS.pineBytes) {
      throw new IndicatorIndexError(`indicators[${index}] 的 Pine 超过 200 KB`);
    }
    return { type: 'inline', pine };
  }
  if (object['type'] === 'file') {
    const url = stringOf(object['url'], `indicators[${index}].source.url`);
    const sha256 = stringOf(object['sha256'], `indicators[${index}].source.sha256`).toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(sha256)) {
      throw new IndicatorIndexError(`indicators[${index}].source.sha256 必须是 64 位十六进制`);
    }
    return { type: 'file', url, sha256 };
  }
  throw new IndicatorIndexError(`indicators[${index}].source.type 只能是 inline / file`);
}

/** 校验一份索引 JSON。 */
export function parseIndicatorIndex(raw: unknown, options: ParseIndexOptions = {}): ParsedIndex {
  const text = typeof raw === 'string' ? raw : undefined;
  if (text !== undefined && Buffer.byteLength(text, 'utf8') > INDEX_LIMITS.indexBytes) {
    throw new IndicatorIndexError('索引超过 8 MB');
  }
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      throw new IndicatorIndexError('索引不是合法 JSON');
    }
  }
  const root = recordOf(value);
  if (root === undefined) throw new IndicatorIndexError('索引根必须是对象');
  if (root['format'] !== INDICATOR_FORMAT) throw new IndicatorIndexError(`format 必须是 ${INDICATOR_FORMAT}`);
  if (root['formatVersion'] !== INDICATOR_FORMAT_VERSION) {
    throw new IndicatorIndexError(`不支持的 formatVersion:${String(root['formatVersion'])}`);
  }
  const slug = slugOf(root['slug'], 'slug');
  if ((slug === MY_SOURCE_SLUG) || (slug === OFFICIAL_SOURCE_SLUG && options.allowOfficialSlug !== true)) {
    throw new IndicatorIndexError(`slug ${slug} 是保留名`);
  }
  const version = semverOf(root['version'], 'version');
  const revision = positiveIntOf(root['revision'], 'revision');
  const indicatorsRaw = root['indicators'];
  if (!Array.isArray(indicatorsRaw) || indicatorsRaw.length < 1 || indicatorsRaw.length > INDEX_LIMITS.indicators) {
    throw new IndicatorIndexError(`indicators 必须有 1–${INDEX_LIMITS.indicators} 条`);
  }
  const keys = new Set<string>();
  const indicators = indicatorsRaw.map((entry, index) => {
    const object = recordOf(entry);
    if (object === undefined) throw new IndicatorIndexError(`indicators[${index}] 必须是对象`);
    const key = keyOf(object['key']);
    if (keys.has(key)) throw new IndicatorIndexError(`indicators[${index}].key 重复:${key}`);
    keys.add(key);
    if (typeof object['overlay'] !== 'boolean') {
      throw new IndicatorIndexError(`indicators[${index}].overlay 必须是布尔值`);
    }
    const tagsRaw = object['tags'];
    if (tagsRaw !== undefined && (!Array.isArray(tagsRaw) || tagsRaw.some((tag) => typeof tag !== 'string'))) {
      throw new IndicatorIndexError(`indicators[${index}].tags 必须是字符串数组`);
    }
    return {
      key,
      title: localizedOf(object['title'], `indicators[${index}].title`),
      description: localizedOf(object['description'], `indicators[${index}].description`),
      family: familyOf(object['family']),
      overlay: object['overlay'],
      plots: plotsOf(object['plots']),
      version: object['version'] === undefined ? version : semverOf(object['version'], `indicators[${index}].version`),
      ...(optionalString(object['publishedAt'], `indicators[${index}].publishedAt`) === undefined
        ? {}
        : { publishedAt: optionalString(object['publishedAt'], `indicators[${index}].publishedAt`) }),
      ...(optionalString(object['author'], `indicators[${index}].author`) === undefined
        ? {}
        : { author: optionalString(object['author'], `indicators[${index}].author`) }),
      ...(optionalString(object['license'], `indicators[${index}].license`) === undefined
        ? {}
        : { license: optionalString(object['license'], `indicators[${index}].license`) }),
      ...(tagsRaw === undefined ? {} : { tags: tagsRaw as string[] }),
      source: sourceOf(object['source'], index),
    } satisfies ParsedIndicator;
  });
  const base = {
    format: INDICATOR_FORMAT,
    formatVersion: INDICATOR_FORMAT_VERSION,
    slug,
    version,
    revision,
    title: localizedOf(root['title'], 'title'),
    description: localizedOf(root['description'], 'description'),
    ...(optionalString(root['homepage'], 'homepage') === undefined ? {} : { homepage: optionalString(root['homepage'], 'homepage') }),
    ...(optionalString(root['repository'], 'repository') === undefined ? {} : { repository: optionalString(root['repository'], 'repository') }),
    ...(optionalString(root['author'], 'author') === undefined ? {} : { author: optionalString(root['author'], 'author') }),
    ...(optionalString(root['license'], 'license') === undefined ? {} : { license: optionalString(root['license'], 'license') }),
    ...(optionalString(root['publishedAt'], 'publishedAt') === undefined ? {} : { publishedAt: optionalString(root['publishedAt'], 'publishedAt') }),
    ...(optionalString(root['minHostVersion'], 'minHostVersion') === undefined ? {} : { minHostVersion: optionalString(root['minHostVersion'], 'minHostVersion') }),
    indicators,
    indexHash: options.indexHash ?? sha256Hex(text ?? JSON.stringify(value)),
    raw: text ?? JSON.stringify(value),
  } satisfies ParsedIndex;
  return base;
}
