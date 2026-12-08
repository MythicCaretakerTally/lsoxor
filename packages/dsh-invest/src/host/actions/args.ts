// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 参数预校验:JSON Schema 的一个最小子集。
 *
 * 为什么自己写:这一版只需要拦住「明显错的调用」(缺字段、类型不对、枚举外),
 * 而引一个完整的 JSON Schema 实现会把它的方言整个变成动作契约的一部分。
 * 所以只解释动作真的会写的关键字;**不认识的关键字一律放行**,这样动作作者
 * 仍可写更细的 schema 给 agent 自检,宿主不会因为看不懂而误拒。
 *
 * 校验失败是**返回值**(错误句子),不是异常 —— 它最终会变成 `bad-args` 失败码。
 *
 * @module dsh-invest/host/actions/args
 */

import type { ActionArgsSchema } from '../../shared/actions.ts';

/**
 * 校验一次动作参数。
 * @param schema - 动作声明的 `args`(JSON Schema 子集)。
 * @param args - 实参。
 * @returns 第一条不合规的说明;`undefined` 表示通过。
 */
export function validateArgs(schema: ActionArgsSchema, args: unknown): string | undefined {
  return validate(schema, args, 'args');
}

/** 普通对象(不是数组、不是 null)。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 一个值是否符合声明的基础类型;不认识的类型名放行。 */
function matchesType(type: string, value: unknown): boolean {
  switch (type) {
    case 'object':
      return isRecord(value);
    case 'array':
      return Array.isArray(value);
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'null':
      return value === null;
    default:
      return true;
  }
}

/**
 * 递归校验一个值。
 * @param schema - 该层的 schema;不是对象就视为没有约束。
 * @param value - 该层的值。
 * @param path - 给人看的位置(`args.source`、`args.tags[0]`)。
 * @returns 第一条不合规的说明;`undefined` 表示通过。
 */
function validate(schema: unknown, value: unknown, path: string): string | undefined {
  if (!isRecord(schema)) return undefined;
  if (typeof schema.type === 'string' && !matchesType(schema.type, value)) {
    return `${path} 应为 ${schema.type}`;
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((candidate) => Object.is(candidate, value))) {
    return `${path} 必须是 ${schema.enum.join(' / ')} 之一`;
  }
  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) {
      return `${path} 不能小于 ${schema.minimum}`;
    }
    if (typeof schema.maximum === 'number' && value > schema.maximum) {
      return `${path} 不能大于 ${schema.maximum}`;
    }
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) {
      return `${path} 至少 ${schema.minItems} 项`;
    }
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) {
      return `${path} 至多 ${schema.maxItems} 项`;
    }
    const items = schema.items;
    if (isRecord(items)) {
      for (let index = 0; index < value.length; index += 1) {
        const error = validate(items, value[index], `${path}[${index}]`);
        if (error !== undefined) return error;
      }
    }
    return undefined;
  }
  if (isRecord(value)) {
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        // 只认字符串键;0/'' 之类的 JSON Schema 非规范值不参与校验。
        if (typeof key === 'string' && !Object.hasOwn(value, key)) {
          return `${path} 缺少 ${key}`;
        }
      }
    }
    const properties = schema.properties;
    if (isRecord(properties)) {
      for (const [key, child] of Object.entries(properties)) {
        if (!Object.hasOwn(value, key)) continue;
        const error = validate(child, value[key], `${path}.${key}`);
        if (error !== undefined) return error;
      }
    }
  }
  return undefined;
}
