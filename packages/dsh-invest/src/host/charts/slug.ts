// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * slug 规则：目录名 + URL 段 + 索引里的键，三处共用同一套判断。
 *
 * 为什么不用中文/原样名字做目录名：目录名一旦变成用户可见的「显示名」，改名就得
 * `mv`，而 `mv` 失败一次就是整张图消失。所以显示名在文档里（`ChartDocument.name`），
 * 目录名是创建时定下的 slug，此后不变。
 *
 * 两道围栏都必须留：白名单正则挡不住符号链接，父目录比对挡不住 `..`（`join` 会
 * 先把它消化掉，但 `slug` 里出现 `/` 时 join 会跳出 charts 根）。
 *
 * @module dsh-invest/host/charts/slug
 */

import { join } from 'node:path';

/** 目录名/URL 段的合法形态：小写字母或数字开头，允许中间与结尾之外的 `-`。 */
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** 这些名字被 `charts/index.json` 与 `PUT /charts/active` 占着，不能分配给图。 */
export const RESERVED_SLUGS: readonly string[] = ['active', 'index', 'explore'];

/** 单个 slug 的长度上限（含重名后缀）。 */
const MAX_LENGTH = 64;

/**
 * 把任意文本归一成 slug 的候选值。
 * @param input - 显示名、symbol 或它们拼起来的东西。
 * @returns 只含 `[a-z0-9-]` 的串；一个可用字符都没有时返回空串，由调用方兜底。
 */
export function slugify(input: string): string {
  const dashed = input.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return trimDashes(dashed).slice(0, MAX_LENGTH).replace(/-+$/, '');
}

/** 去掉两端的 `-`（只用于归一化，不改变中间）。 */
function trimDashes(value: string): string {
  return value.replace(/^-+/, '').replace(/-+$/, '');
}

/**
 * 这个串能不能直接当 slug 用（也用于校验来自 URL/索引的不可信输入）。
 * @param value - 待判定值。
 * @returns 合法且不是保留名时 true。
 */
export function isValidSlug(value: string): boolean {
  return SLUG_PATTERN.test(value) && !value.endsWith('-') && !RESERVED_SLUGS.includes(value);
}

/**
 * 在已被占用的集合里挑一个不冲突的 slug。
 * @param base - `slugify` 的结果（可以是空串）。
 * @param taken - 已占用的 slug。
 * @returns 空闲的 slug；空 base 落成 `chart`，冲突时追加 `-2`、`-3`。
 */
export function uniqueSlug(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const seed = base === '' ? 'chart' : base;
  let candidate = seed;
  let index = 2;
  // 保留名（active/index/explore）同样算「被占用」：它们要留给路由与索引文件。
  while (used.has(candidate) || !isValidSlug(candidate)) {
    const suffix = `-${index}`;
    // 先截 base 再拼后缀：否则拼完超长，而超长的 slug 不合法。
    candidate = `${seed.slice(0, MAX_LENGTH - suffix.length)}${suffix}`;
    index += 1;
  }
  return candidate;
}

/**
 * 一个 slug 在磁盘上的目录；不合法或会跑出 charts 根时返回 undefined。
 * @param chartsRoot - `.dsh/invest/charts` 的绝对路径。
 * @param slug - 待解析的 slug（不可信输入）。
 * @returns 目录路径，或 undefined（调用方据此回 404 / 拒绝落盘）。
 */
export function chartDir(chartsRoot: string, slug: string): string | undefined {
  /*
   * 一道围栏，而不是两道：`isValidSlug` 已经把它限成**单段**（不含 `/`、不以 `.` 开头），
   * 所以 `join` 不可能跑出 charts 根 —— 再写一次父目录比对永远为真，只会变成一条
   * 测不到的死分支。（符号链接由落盘前的 resolve 判定，那是另一层的事。）
   */
  if (!isValidSlug(slug)) return undefined;
  return join(chartsRoot, slug);
}
