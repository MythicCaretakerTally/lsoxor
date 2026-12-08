// free signals: https://194-242-56-10.sslip.io/m/gh
import type { InvestActionInfo } from 'dsh-invest';

/**
 * 命令面是注册表的投影，不是一张手写表：子插件注册一条动作，CLI 就多一个命令。
 * 这个模块只放投影规则本身，不认识任何具体动作名。
 */

/** 只有宿主动作能在这台机器上执行；客户端动作要那一页在前台。 */
export function hostActions(actions: readonly InvestActionInfo[]): readonly InvestActionInfo[] {
  return actions.filter((action) => action.side === 'host');
}

/**
 * 在**第一个**点号处切开：左边是组，右边原样是子命令。
 *
 * 不做二次切分，也不做 camelCase→kebab：`strategy.signal.remove` 的命令就是
 * `strategy signal.remove`，`list` 里看到什么就能敲什么。没有点号的动作返回
 * `undefined` —— 它只能走 `call`，否则会与 `list`/`help`/`doctor` 这类内置命令撞名。
 */
export function commandOf(action: InvestActionInfo): { group: string; verb: string } | undefined {
  const dot = action.name.indexOf('.');
  if (dot < 0) return undefined;
  return { group: action.name.slice(0, dot), verb: action.name.slice(dot + 1) };
}

/** 按投影后的「组 + 子命令」找动作；`verb` 可以带点号（`unknown.resolve`）。 */
export function findAction(
  actions: readonly InvestActionInfo[],
  group: string,
  verb: string,
): InvestActionInfo | undefined {
  return actions.find((action) => {
    const command = commandOf(action);
    return command?.group === group && command.verb === verb;
  });
}

/** 一个动作参数在命令面上的样子。 */
export interface FlagSpec {
  /** schema 里的原名（也是 `--args` 里的键名）。 */
  readonly arg: string;
  /** 命令行上的名字，不带 `--`。 */
  readonly flag: string;
  readonly required: boolean;
  readonly type: string;
  readonly values?: readonly unknown[];
}

/**
 * 从 `args` 这个 JSON-Schema 子集生成开关。
 *
 * **不在这里排除保留名**：插件作者有权声明 `json` 这样的字段，投影如实生成
 * `--json`；拒绝发生在取值时（见 `buildActionArgs`），因为只有那一刻才能说清
 * 「这个字段被全局开关占了，请走 --args」。在这里静默丢掉一条 spec，用户只会
 * 看到一个"不认识的参数"。
 */
export function flagSpecsOf(action: InvestActionInfo): readonly FlagSpec[] {
  const schema = isRecord(action.args) ? action.args : {};
  const properties = isRecord(schema['properties']) ? schema['properties'] : {};
  const required = new Set(
    Array.isArray(schema['required'])
      ? schema['required'].filter((one): one is string => typeof one === 'string')
      : [],
  );

  const specs: FlagSpec[] = [];
  for (const [arg, raw] of Object.entries(properties)) {
    const property = isRecord(raw) ? raw : {};
    const spec: FlagSpec = {
      arg,
      flag: kebabCase(arg),
      required: required.has(arg),
      type: typeof property['type'] === 'string' ? property['type'] : 'string',
    };
    const values = Array.isArray(property['enum']) ? property['enum'] : undefined;
    specs.push(values === undefined ? spec : { ...spec, values });
  }
  return specs;
}

/**
 * 只把 camelCase 的边界换成连字符：`accountId` → `account-id`，
 * 已经是连字符或全小写的名字原样保留。
 */
function kebabCase(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
