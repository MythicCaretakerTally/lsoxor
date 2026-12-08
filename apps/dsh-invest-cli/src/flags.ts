// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { readFileSync } from 'node:fs';

import type { InvestActionInfo } from 'dsh-invest';

import { flagSpecsOf, type FlagSpec } from './manifest.ts';

/**
 * 这些名字已经被全局开关或逃生门占用。动作声明同名参数时**不生成可用的开关**：
 * 用户只能把值放进 `--args`，否则一个 `--json` 到底该给谁就成了猜测。
 *
 * `session-id` 也在这里，尽管 CLI 并不提供 `--session-id`：会话身份只能从
 * `DSH_SESSION_ID` 来（见 spec §3.6），动作自己声明 `sessionId` 也不例外。
 */
export const RESERVED_FLAGS: readonly string[] = [
  'json',
  'help',
  'fields',
  'url',
  'token',
  'endpoint',
  'workspace',
  'profile',
  'timeout',
  'start-timeout',
  'no-spawn',
  'keep',
  'verbose',
  'quiet',
  'args',
  'session-id',
];

/** 全局开关的解析结果。缺省值在这里定死，`main` 不再重复一遍。 */
export interface GlobalFlags {
  readonly json: boolean;
  readonly help: boolean;
  /** `--fields a,b`；没给时缺席（而不是空数组），调用方据此判断要不要裁剪。 */
  readonly fields?: readonly string[];
  readonly url?: string;
  readonly token?: string;
  readonly endpoint?: string;
  readonly workspace?: string;
  readonly profile: string;
  /** 单次请求超时；没给时交给底层默认。 */
  readonly timeoutMs?: number;
  readonly startTimeoutMs: number;
  readonly noSpawn: boolean;
  readonly keep: boolean;
  readonly verbose: boolean;
  readonly quiet: boolean;
}

const BOOLEAN_SWITCHES = new Set(['json', 'help', 'no-spawn', 'keep', 'verbose', 'quiet']);
const VALUE_SWITCHES = new Set([
  'fields',
  'url',
  'token',
  'endpoint',
  'workspace',
  'profile',
  'timeout',
  'start-timeout',
]);

/** 解释器的内部可写形态；对外只暴露只读的 `GlobalFlags`。 */
type MutableGlobalFlags = { -readonly [K in keyof GlobalFlags]: GlobalFlags[K] };

/**
 * 把 argv 拆成「全局开关 / 命令路径 / 动作参数」。
 *
 * 规则只有四条：
 * 1. 认得的全局开关**无论出现在哪**都抽走，`--x v` 与 `--x=v` 两种写法都收。
 * 2. 命令路径是**第一个不认得的开关之前**的裸 token。之后的裸 token 一律进 `raw`：
 *    它们可能是某个动作开关的值，这里没有 schema，不能替它判断。
 * 3. `--` 是硬终止：它之后的一切原样进 `raw`，不再当全局开关看。
 * 4. `-h` 是 `--help` 的简写。
 *
 * 注意 `--args` 与 `--session-id` **不是全局开关**，它们留在 `raw` 里交给
 * `buildActionArgs`（前者是逃生门，后者要被明确拒绝）。
 */
export function parseGlobal(
  argv: readonly string[],
): { globals: GlobalFlags; command: readonly string[]; raw: readonly string[] } | { error: string } {
  const globals: MutableGlobalFlags = {
    json: false,
    help: false,
    profile: 'web',
    startTimeoutMs: 30000,
    noSpawn: false,
    keep: false,
    verbose: false,
    quiet: false,
  };
  const command: string[] = [];
  const raw: string[] = [];
  let collectingCommand = true;

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === undefined) break;

    if (token === '--') {
      raw.push(...argv.slice(index + 1));
      break;
    }

    // 负号开头的裸 token 不是命令名。`-` 单独一个按位置参数处理。
    if (!token.startsWith('-') || token === '-') {
      (collectingCommand ? command : raw).push(token);
      continue;
    }

    if (token === '-h') {
      globals.help = true;
      continue;
    }

    // 单个负号开关不认识：从这里开始就是动作参数区。
    if (!token.startsWith('--')) {
      collectingCommand = false;
      raw.push(token);
      continue;
    }

    const eq = token.indexOf('=');
    const name = eq < 0 ? token.slice(2) : token.slice(2, eq);
    const inline = eq < 0 ? undefined : token.slice(eq + 1);

    if (BOOLEAN_SWITCHES.has(name)) {
      const value = inline === undefined ? true : booleanOf(inline);
      if (value === undefined) return { error: `全局开关 --${name} 只接受 true/false` };
      setBoolean(globals, name, value);
      continue;
    }

    if (VALUE_SWITCHES.has(name)) {
      let value = inline;
      if (value === undefined) {
        const next = argv[index + 1];
        // 值本身以负号开头只可能是另一个开关或写错了；宁可报缺值，也不吃掉它。
        if (next === undefined || next.startsWith('-')) {
          return { error: `全局开关 --${name} 缺少值` };
        }
        value = next;
        index += 1;
      }
      const error = setValue(globals, name, value);
      if (error !== undefined) return { error };
      continue;
    }

    // 不认识的开关：动作参数从这里开始。
    collectingCommand = false;
    raw.push(token);
  }

  return { globals, command, raw };
}

/**
 * 把 `raw` 按动作的 schema 翻译成参数对象。
 *
 * 与 `parseGlobal` 的分工是刻意的：这里**只**认识这个动作声明的开关，所以
 * 「不认识的参数」能立刻列出可接受的那几个。
 */
export function buildActionArgs(
  action: InvestActionInfo,
  raw: readonly string[],
): { args: Record<string, unknown> } | { error: string } {
  // 互斥先做一次词法判定：否则某个字段本身还有错时，会把「你同时给了两种写法」
  // 这条更根本的用法错误盖掉。`--args` 的 JSON 值不会以 `--` 开头，所以这个
  // 判定不需要先解析它。
  if (raw.some((token) => token === '--args' || token.startsWith('--args='))) {
    const hasFieldSwitch = raw.some(
      (token) => token !== '--args' && !token.startsWith('--args=') && token.startsWith('--'),
    );
    if (hasFieldSwitch) {
      return { error: '--args 与逐字段开关互斥，只能二选一' };
    }
  }

  const specs = flagSpecsOf(action);
  const byFlag = new Map(specs.map((spec) => [spec.flag, spec]));
  const args: Record<string, unknown> = {};
  let escapedArgs: string | undefined;
  let index = 0;

  while (index < raw.length) {
    const token = raw[index];
    if (token === undefined) break;

    if (!token.startsWith('--')) {
      return { error: `多余的参数 ${token}（它前面没有开关名）` };
    }

    const eq = token.indexOf('=');
    const name = eq < 0 ? token.slice(2) : token.slice(2, eq);
    const inline = eq < 0 ? undefined : token.slice(eq + 1);

    if (name === 'args') {
      if (inline === undefined) {
        const next = raw[index + 1];
        if (next === undefined) return { error: '--args 缺少 JSON 值' };
        escapedArgs = next;
        index += 1;
      } else {
        escapedArgs = inline;
      }
      index += 1;
      continue;
    }

    const negation = name.startsWith('no-') ? name.slice(3) : undefined;
    let spec = byFlag.get(name);
    let negated = false;
    if (spec === undefined && negation !== undefined) {
      const candidate = byFlag.get(negation);
      if (candidate?.type === 'boolean') {
        spec = candidate;
        negated = true;
      }
    }

    if (spec !== undefined && RESERVED_FLAGS.includes(spec.flag)) {
      return { error: `参数 --${spec.flag} 与全局开关同名，请用 --args 传` };
    }
    if (spec === undefined) {
      if (RESERVED_FLAGS.includes(name)) {
        return { error: `参数 --${name} 与全局开关同名，请用 --args 传` };
      }
      return { error: unknownFlag(name, specs) };
    }

    if (spec.type === 'boolean') {
      if (negated && inline !== undefined) {
        return { error: `参数 --no-${spec.flag} 不接受值（要显式传值请用 --${spec.flag}=false）` };
      }
      if (negated) {
        args[spec.arg] = false;
        index += 1;
        continue;
      }
      if (inline === undefined) {
        args[spec.arg] = true;
        index += 1;
        continue;
      }
      const value = booleanOf(inline);
      if (value === undefined) return { error: `参数 --${spec.flag} 只接受 true/false` };
      args[spec.arg] = value;
      index += 1;
      continue;
    }

    let value = inline;
    if (value === undefined) {
      const next = raw[index + 1];
      // 下一个 token 是开关时不能当值:否则 `--strategy-id --mode paper` 会把
      // `--mode` 当成一个合法的 id 发给宿主。字面值确实以 `--` 开头时走 `--x=...`。
      if (next === undefined || next.startsWith('--')) {
        return { error: `参数 --${spec.flag} 缺少值` };
      }
      value = next;
      index += 1;
    }
    index += 1;

    const parsed = coerce(spec, value);
    if ('error' in parsed) return { error: parsed.error };

    // 枚举校验放在类型转换之后：数字枚举也按值比较，而不是按字符串。
    const allowed = spec.values;
    if (allowed !== undefined) {
      const items = Array.isArray(parsed.value) ? parsed.value : [parsed.value];
      const rejected = items.filter((one) => !allowed.includes(one));
      if (rejected.length > 0) {
        return {
          error: `参数 --${spec.flag} 的值 ${String(rejected[0])} 不在允许范围：${allowed.join('、')}`,
        };
      }
    }

    if (spec.type === 'array') {
      const items = parsed.value as readonly unknown[];
      const existing = args[spec.arg];
      args[spec.arg] = Array.isArray(existing) ? [...existing, ...items] : [...items];
    } else {
      args[spec.arg] = parsed.value;
    }
  }

  if (escapedArgs !== undefined) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(escapedArgs);
    } catch (error) {
      return { error: `--args 不是合法 JSON：${describeError(error)}` };
    }
    if (!isRecord(parsed)) return { error: '--args 需要一个 JSON 对象' };
    // 逃生门不预校验 schema：它是给「投影不干净」的动作用的，校验在宿主侧。
    return { args: parsed };
  }

  const missing = specs.filter((spec) => spec.required && !(spec.arg in args));
  if (missing.length > 0) {
    return { error: `缺少必填参数：${missing.map(renderFlag).join('、')}` };
  }

  return { args };
}

/**
 * `object` / `array` 的值可以是内联 JSON，也可以是 `@file`。文件在这里当场读：
 * 这是 CLI 的输入层，不该让"被解析的对象"知道磁盘。
 */
function readJson(value: string): { value: unknown } | { error: string } {
  let text = value;
  if (value.startsWith('@')) {
    const path = value.slice(1);
    if (path === '') return { error: '需要一个 @ 后面的文件路径' };
    try {
      text = readFileSync(path, 'utf8');
    } catch (error) {
      return { error: `读不了文件 ${path}：${describeError(error)}` };
    }
  }
  try {
    return { value: JSON.parse(text) };
  } catch (error) {
    return { error: `不是合法 JSON：${describeError(error)}` };
  }
}

function coerce(spec: FlagSpec, value: string): { value: unknown } | { error: string } {
  switch (spec.type) {
    case 'number': {
      const number = Number(value);
      if (value.trim() === '' || !Number.isFinite(number)) {
        return { error: `参数 --${spec.flag} 需要一个数字（收到 ${value}）` };
      }
      return { value: number };
    }
    case 'integer': {
      const number = Number(value);
      if (value.trim() === '' || !Number.isInteger(number)) {
        return { error: `参数 --${spec.flag} 需要一个整数（收到 ${value}）` };
      }
      return { value: number };
    }
    case 'array': {
      const trimmed = value.trim();
      if (value.startsWith('@') || trimmed.startsWith('[') || trimmed.startsWith('{') || trimmed.startsWith('"')) {
        const parsed = readJson(value);
        if ('error' in parsed) return { error: `参数 --${spec.flag} ${parsed.error}` };
        if (!Array.isArray(parsed.value)) {
          return { error: `参数 --${spec.flag} 需要一个 JSON 数组` };
        }
        return { value: parsed.value };
      }
      const items = trimmed === '' ? [] : trimmed.split(',').map((one) => one.trim());
      return { value: items };
    }
    case 'object': {
      const parsed = readJson(value);
      if ('error' in parsed) return { error: `参数 --${spec.flag} ${parsed.error}` };
      if (!isRecord(parsed.value)) {
        return { error: `参数 --${spec.flag} 需要一个 JSON 对象` };
      }
      return { value: parsed.value };
    }
    default:
      return { value };
  }
}

function unknownFlag(name: string, specs: readonly FlagSpec[]): string {
  const accepted =
    specs.length === 0
      ? '这个动作不接受参数'
      : `这个动作的参数：${specs.map(renderFlag).join('、')}`;
  return `不认识的参数 --${name}（${accepted}）`;
}

/**
 * 提示里的开关写法。保留名**不能**当成可用的开关列出来:它在 `parseGlobal` 那层
 * 会被全局开关吞掉,用户照着提示敲只会绕回同一句错误。把 `--args` 直接写在这里。
 *
 * `help` 也用它：动作帮助里印出来的开关与实际能敲的必须是同一个形状。
 */
export function renderFlag(spec: FlagSpec): string {
  return RESERVED_FLAGS.includes(spec.flag)
    ? `--${spec.flag}（请用 --args 传）`
    : `--${spec.flag}`;
}

function booleanOf(text: string): boolean | undefined {
  if (text === 'true') return true;
  if (text === 'false') return false;
  return undefined;
}

function setBoolean(globals: MutableGlobalFlags, name: string, value: boolean): void {
  switch (name) {
    case 'json':
      globals.json = value;
      return;
    case 'help':
      globals.help = value;
      return;
    case 'no-spawn':
      globals.noSpawn = value;
      return;
    case 'keep':
      globals.keep = value;
      return;
    case 'verbose':
      globals.verbose = value;
      return;
    case 'quiet':
      globals.quiet = value;
      return;
  }
}

function setValue(globals: MutableGlobalFlags, name: string, value: string): string | undefined {
  switch (name) {
    case 'fields':
      globals.fields = value
        .split(',')
        .map((one) => one.trim())
        .filter((one) => one !== '');
      return undefined;
    case 'url':
      globals.url = value;
      return undefined;
    case 'token':
      globals.token = value;
      return undefined;
    case 'endpoint':
      globals.endpoint = value;
      return undefined;
    case 'workspace':
      globals.workspace = value;
      return undefined;
    case 'profile':
      globals.profile = value;
      return undefined;
    case 'timeout':
    case 'start-timeout': {
      const number = Number(value);
      // 0 毫秒按"立刻超时"拒绝 —— 用户要的几乎不可能是"不设上限"。
      if (value.trim() === '' || !Number.isInteger(number) || number < 0
        || (name === 'timeout' && number === 0)) {
        return `全局开关 --${name} 需要一个正毫秒数（收到 ${value}）`;
      }
      if (name === 'timeout') globals.timeoutMs = number;
      else globals.startTimeoutMs = number;
      return undefined;
    }
    default:
      return undefined;
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
