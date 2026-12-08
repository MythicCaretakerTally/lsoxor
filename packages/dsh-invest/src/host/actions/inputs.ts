/**
 * 宿主动作的常规入参读取：普通对象、可选/必填字符串、布尔与整数区间。
 *
 * 只做动作实现这一层的收窄（去空白、限长、区间）；schema 类型/枚举预校验在
 * `args.ts`，失败一律 `bad-args`。
 *
 * @module dsh-invest/host/actions/inputs
 */

import { codedError } from '../../shared/actions.ts';

/** 普通对象；数组与 null 不算。 */
export function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 可选字符串（去空白、限长）；空串视为没给。 */
export function optionalText(args: unknown, key: string, maxLength = 128): string | undefined {
  const value = recordOf(args)?.[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw codedError('bad-args', `${key} 必须是字符串`);
  const text = value.trim();
  if (text === '') return undefined;
  if (text.length > maxLength) throw codedError('bad-args', `${key} 不能超过 ${maxLength} 个字符`);
  return text;
}

/** 必填字符串。 */
export function requiredText(args: unknown, key: string, maxLength = 128): string {
  const text = optionalText(args, key, maxLength);
  if (text === undefined) throw codedError('bad-args', `${key} 必须是非空字符串`);
  return text;
}

/** 可选布尔。 */
export function optionalBoolean(args: unknown, key: string): boolean | undefined {
  const value = recordOf(args)?.[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw codedError('bad-args', `${key} 必须是布尔值`);
  return value;
}

/** 可选整数区间。 */
export function optionalInteger(args: unknown, key: string, min: number, max: number): number | undefined {
  const value = recordOf(args)?.[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw codedError('bad-args', `${key} 必须是 ${min}..${max} 的整数`);
  }
  return value;
}

/** 字符串数组（去空、去重、保序）。 */
export function stringsOf(args: unknown, key: string, maxItems: number): string[] | undefined {
  const value = recordOf(args)?.[key];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length === 0) {
    throw codedError('bad-args', `${key} 必须是非空字符串数组`);
  }
  if (value.length > maxItems) throw codedError('bad-args', `${key} 一次最多 ${maxItems} 项`);
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string' || entry.trim() === '') {
      throw codedError('bad-args', `${key} 的每一项都必须是非空字符串`);
    }
    const text = entry.trim();
    if (!out.includes(text)) out.push(text);
  }
  return out;
}

/** 可选枚举;缺省为 undefined。 */
export function optionalEnum<T extends string>(
  args: unknown,
  key: string,
  allowed: readonly T[],
): T | undefined {
  const value = recordOf(args)?.[key];
  if (value === undefined) return undefined;
  const match = typeof value === 'string' ? allowed.find((one) => one === value) : undefined;
  if (match === undefined) throw codedError('bad-args', `${key} 只接受 ${allowed.join(' / ')}`);
  return match;
}

/**
 * 解析 `include`:只认集合内的键,重复项合并。
 *
 * 与 `detail:"full"` 分工:`include` 逐项放大,`full` 一次给全。
 * @param args - 动作参数。
 * @param allowed - 允许的键。
 * @returns 规范化后的集合;缺省为空集。
 */
export function includeOf(args: unknown, allowed: readonly string[]): Set<string> {
  const out = new Set<string>();
  const value = recordOf(args)?.['include'];
  if (value === undefined) return out;
  if (!Array.isArray(value)) {
    throw codedError('bad-args', `include 必须是字符串数组,取值 ${allowed.join(' / ')}`);
  }
  for (const entry of value) {
    const match = typeof entry === 'string' ? allowed.find((one) => one === entry) : undefined;
    if (match === undefined) {
      throw codedError('bad-args', `include 只接受 ${allowed.join(' / ')}`);
    }
    out.add(match);
  }
  return out;
}
