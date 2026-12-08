// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 记录校验的最小工具集。
 *
 * ## 为什么不用 zod
 *
 * 宿主 storage-domain 的记录 schema 类型是 zod 的 `ZodType<V>`,但它在**唯一**
 * 的使用点只做一件事:
 *
 * ```ts
 * parsed = parseRecord(spec.name, table, key, () => tableSpec.valueSchema.parse(raw))
 * ```
 *
 * 也就是说,**运行期契约只有 `parse(value): V` 一个方法**。于是这里有两条路:
 * 引入 zod 依赖,或者把这个结构面重述一遍。本项目一律选后者,理由与
 * `src/client/types.ts` 逐字相同:为了一个方法建立一条外部依赖(以及它在模块图里的
 * 顺序约束、包体积、供应链)不划算。代价同样写在那边 —— **这些声明会随宿主演进而失真**,
 * 所以 `defineInvestDomain` 会在模块加载期自检,而不是声明完就当它是真的。
 *
 * ## 为什么错误消息要带路径
 *
 * `parseRecord` 把我们的异常折成 `invalid-record` 并**丢掉消息**。于是消息的唯一
 * 消费者是排查的人 —— 而"某个字段不合法"和"`fills.price` 期望有限数,收到 \"12\""之间的
 * 差距,就是十分钟和半小时的差距。所以 `record` 会把字段名包进消息。
 *
 * @module dsh-invest/host/storage/validate
 */

import { epochMs, type EpochMs } from '../../shared/market/time.ts';

/** 一个把未知值收窄成 `T` 的校验器;不合法就抛。 */
export type Check<T> = (raw: unknown) => T;

/** 抛出一条校验失败。 */
function fail(message: string): never {
  throw new TypeError(message);
}

/**
 * 是不是一个普通对象(排除 null 与数组)。
 * @param value - 待判定的值。
 * @returns 是普通对象时为 true。
 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 任意字符串(允许空串 —— 备注这类字段的空串是有意义的)。 */
export const str: Check<string> = (raw) => (typeof raw === 'string' ? raw : fail('期望字符串'));

/** 非空字符串。 */
export const nonEmptyStr: Check<string> = (raw) => {
  const value = str(raw);
  return value === '' ? fail('期望非空字符串') : value;
};

/** 有限数。 */
export const num: Check<number> = (raw) => (typeof raw === 'number' && Number.isFinite(raw)
  ? raw
  : fail('期望有限数'));

/** 非负整数(数量、序号这类)。 */
export const int: Check<number> = (raw) => {
  const value = num(raw);
  return Number.isInteger(value) && value >= 0 ? value : fail('期望非负整数');
};

/** 布尔。 */
export const bool: Check<boolean> = (raw) => (typeof raw === 'boolean'
  ? raw
  : fail('期望布尔'));

/** UTC 毫秒时间戳(走共享的 `epochMs`,于是存储与读取用的是同一个定义)。 */
export const epoch: Check<EpochMs> = (raw) => epochMs(num(raw));

/** 枚举之一。开放集合刻意不做:未知取值必须炸,而不是落进某个默认分支。 */
export function oneOf<const T extends readonly string[]>(allowed: T): Check<T[number]> {
  return (raw) => {
    const value = str(raw);
    return (allowed as readonly string[]).includes(value)
      ? value as T[number]
      : fail(`期望 ${allowed.join(' | ')} 之一,收到 ${JSON.stringify(value)}`);
  };
}

/** 可为缺省。**只接受 `undefined`** —— `null` 不当"空",它是宿主"从未写过"的哨兵。 */
export function optionalOf<T>(check: Check<T>): Check<T | undefined> {
  return (raw) => (raw === undefined ? undefined : check(raw));
}

/** 数组,逐元素校验。 */
export function listOf<T>(check: Check<T>): Check<readonly T[]> {
  return (raw) => {
    if (!Array.isArray(raw)) fail('期望数组');
    return raw.map((item) => check(item));
  };
}

/**
 * 按形状校验一个对象。
 *
 * **未声明的键被丢掉**(与 zod 的默认行为一致)。丢掉而不是报错,是为了让
 * "旧版本读新记录"仍然能读 —— 但那也正是它危险的地方:TS 接口加了字段而这里
 * 忘了加时,**写盘成功、下次打开被静默剥掉**。这个缺陷族由
 * {@link selfCheckDomain} 的往返自检兜住(这是 dsh-git 用一段悔过注释换来的教训)。
 * @param shape - 每个字段的校验器。
 * @returns 该形状的校验器。
 */
export function record<T extends object>(
  shape: { readonly [K in keyof T]: Check<T[K]> },
): Check<T> {
  const keys = Object.keys(shape) as (keyof T)[];
  return (raw) => {
    if (!isPlainObject(raw)) fail('期望对象');
    const out: Record<string, unknown> = {};
    for (const key of keys) {
      const name = String(key);
      try {
        const value = shape[key](raw[name]);
        // `undefined` 不写进结果:可选字段"缺席"必须保持缺席。
        // 写成 `key: undefined` 会让"解析过一遍"改变对象的形状,于是
        // 深比较、JSON 往返与"再写回去"三者对同一个值给出不同答案。
        if (value !== undefined) out[name] = value;
      } catch (error) {
        fail(`字段 ${name}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return out as T;
  };
}

/**
 * 结构化深比较(只覆盖 JSON 可序列化值)。
 *
 * 自检用它而不是 `JSON.stringify` 比较:后者对**键顺序**敏感,于是"合法但键序不同"
 * 会被报成缺陷 —— 一个会自己制造假警报的检查,很快就没人信了。
 * @param a - 左值。
 * @param b - 右值。
 * @returns 结构与值都相同时为 true。
 */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => deepEqual(item, b[index]));
  }
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key) => key in b && deepEqual(a[key], b[key]));
}
