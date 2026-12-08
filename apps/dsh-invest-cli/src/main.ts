// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import type { ActionResult, InvestActionInfo } from 'dsh-invest';

import { attach, fail, reportError, workspaceOf, type Attached, type IO } from './attach.ts';
import { effectiveActionTimeout, type HostClient } from './client.ts';
import { runDoctor, runHelp, runList, runVersion, USAGE } from './commands.ts';
import { EXIT, exitCodeOfOutcome, outcomeOf, type OUTCOME } from './exit.ts';
import { buildActionArgs, parseGlobal, RESERVED_FLAGS, type GlobalFlags } from './flags.ts';
import { findAction, flagSpecsOf } from './manifest.ts';
import { projectFields, renderJson, renderText } from './render.ts';
import { sessionIdOf } from './session.ts';

export type { IO } from './attach.ts';

/**
 * 只解析第一个 token。返回值是进程退出码:stdout 只放结果,出错一律 stderr。
 *
 * 分派表就是接口（`—` 表示不适用）:
 *
 * | 命令 | 连宿主 | 允许 spawn |
 * |---|---|---|
 * | `version` / `--help` | 否 | 否 |
 * | `help …` | 是 | 否 |
 * | `list` | 是 | 是 |
 * | `doctor` | 是 | 是 |
 * | 动作 / `call` | 是 | 是 |
 *
 * 无参数等价于 `list`（spec §5）：它是"这台机器能做什么"的入口。
 */
export async function main(argv: readonly string[], io: IO): Promise<number> {
  // 先解析全局开关：`dsh-invest --json version` 必须仍然认得出 `version`。
  const parsed = parseGlobal(argv);
  if ('error' in parsed) {
    // 解析失败时还没有 `globals`，但 --json 仍然应该得到信封而不是一行中文。
    return fail(io, { json: wantsJson(argv) }, EXIT.usage, parsed.error);
  }
  const { globals, command, raw } = parsed;
  const name = command[0];

  // `--help` / `-h` 在任意层级都有效。它永不连宿主：帮助的代价必须比起一个宿主小。
  if (globals.help) {
    if (name === undefined || BUILTINS.has(name)) {
      io.stdout(USAGE);
      return EXIT.ok;
    }
    // `dsh-invest run start --help` 是单个动作的帮助；超过两段就是敲错了。
    if (command.length > 2) {
      return fail(io, globals, EXIT.usage, helpTooLong(command));
    }
    return runHelp(command, [], globals, io);
  }

  switch (name) {
    // 无参数 = list。
    case undefined:
      return runList([], raw, globals, io);
    case 'version': {
      const extra = extraArgsOf(name, command.slice(1), raw);
      return extra === undefined ? runVersion(io) : fail(io, globals, EXIT.usage, extra);
    }
    case 'help':
      return runHelp(command.slice(1), raw, globals, io);
    case 'list':
      return runList(command.slice(1), raw, globals, io);
    case 'doctor': {
      const extra = extraArgsOf(name, command.slice(1), raw);
      return extra === undefined ? runDoctor(globals, io) : fail(io, globals, EXIT.usage, extra);
    }
    case 'call':
      return runCall(command.slice(1), raw, globals, io);
    default:
      break;
  }

  // 投影命令恰好两段：多出来的段数意味着敲错了子命令，不能静默地只跑前两段。
  if (command.length > 2) {
    return fail(
      io,
      globals,
      EXIT.usage,
      `命令太长：${command.join(' ')}。动作命令是「组 子命令」两段；参数请用 --开关 或 --args 传。`,
    );
  }
  const verb = command[1];
  if (verb === undefined) {
    return fail(
      io,
      globals,
      EXIT.usage,
      `不认识的命令：${name}（动作命令是「组 子命令」两段）`,
    );
  }
  return runProjected(name, verb, raw, globals, io);
}

const BUILTINS = new Set(['version', 'help', 'list', 'doctor', 'call']);

function helpTooLong(command: readonly string[]): string {
  return `help 最多接受「组 子命令」两段：${command.join(' ')}`;
}

/**
 * `version` / `doctor` 只接受零参数：多一个裸 token 或开关都是敲错了。
 *
 * 动作名可以恰好长成 `version.x` / `doctor.x`，命令面于是与 builtin 撞名 ——
 * 这里顺手指出唯一可行的入口（`call`），否则用户只会看到一句「不接受参数」，
 * 而真正想调的那条动作仍然够不着。
 */
function extraArgsOf(
  name: string,
  rest: readonly string[],
  raw: readonly string[],
): string | undefined {
  if (rest.length > 0) {
    const first = rest[0] ?? '';
    const callHint = first === '' ? '' : `；若它是一条动作，用 dsh-invest call ${name}.${first}`;
    return `${name} 不接受位置参数：${rest.join(' ')}${callHint}`;
  }
  if (raw.length > 0) return `${name} 不认识的参数：${raw.join(' ')}`;
  return undefined;
}

/** `call <name>`：逃生门，任何宿主动作都能用，含没有干净投影的。 */
async function runCall(
  names: readonly string[],
  raw: readonly string[],
  globals: GlobalFlags,
  io: IO,
): Promise<number> {
  const name = names[0];
  if (names.length !== 1 || name === undefined) {
    return fail(io, globals, EXIT.usage, 'call 需要一个动作名：call <name> --args <json>');
  }
  return runResolved(
    (actions) => actions.find((action) => action.name === name),
    name,
    raw,
    globals,
    io,
  );
}

/** `<group> <verb>`：注册表投影出来的命令。 */
async function runProjected(
  group: string,
  verb: string,
  raw: readonly string[],
  globals: GlobalFlags,
  io: IO,
): Promise<number> {
  return runResolved(
    (actions) => findAction(actions, group, verb),
    `${group} ${verb}`,
    raw,
    globals,
    io,
  );
}

/** 发现 → 拉 manifest → 按投影/名字找到动作 → 派发。找不到动作是 8，不是 2。 */
async function runResolved(
  lookup: (actions: readonly InvestActionInfo[]) => InvestActionInfo | undefined,
  description: string,
  raw: readonly string[],
  globals: GlobalFlags,
  io: IO,
): Promise<number> {
  const workspace = workspaceOf(globals, io);
  const attached = await attach(globals, io, workspace);
  if (!attached.ok) return fail(io, globals, attached.code, attached.message);

  try {
    const manifest = await attached.client.listActions();
    const action = lookup(manifest.actions);
    if (action === undefined) {
      return fail(
        io,
        globals,
        EXIT.notFound,
        `没有这个动作：${description}（用 dsh-invest list 看可用动作）`,
      );
    }
    return await runAction(action, raw, globals, io, attached, workspace);
  } catch (error) {
    return reportError(error, io, globals);
  } finally {
    await attached.finish();
  }
}

/** 参数映射、会话检查、派发与输出。所有"在发请求之前就该拒绝"的判断都在这里。 */
async function runAction(
  action: InvestActionInfo,
  raw: readonly string[],
  globals: GlobalFlags,
  io: IO,
  attached: Attached,
  workspace: string,
): Promise<number> {
  const escaped = hasEscapedArgs(raw);

  /*
   * 与全局开关同名的动作参数会被 parseGlobal 先吞掉 —— 用户敲 `--json` 永远到不了
   * action 的参数里。所以必须在拿到动作后拒绝，并明确指向 `--args`，否则用户会
   * 卡在一个"明明传了参数却说没传"的循环里。
   *
   * `args` / `session-id` 除外：它们各有专门的拒绝（前者是逃生门本身，后者由
   * buildActionArgs 报错），不走撞车这条路。
   */
  if (!escaped) {
    const collision = flagSpecsOf(action).find(
      (spec) =>
        spec.flag !== 'args' &&
        spec.flag !== 'session-id' &&
        RESERVED_FLAGS.includes(spec.flag),
    );
    if (collision !== undefined) {
      return fail(
        io,
        globals,
        EXIT.usage,
        `动作 ${action.name} 的参数 --${collision.flag} 与全局开关同名，请用 --args 传`,
      );
    }
  }

  const built = buildActionArgs(action, raw);
  if ('error' in built) {
    return fail(io, globals, EXIT.usage, built.error);
  }

  const sessionId = sessionIdOf(io.env);
  if (Object.hasOwn(built.args, 'sessionId') && built.args['sessionId'] !== sessionId) {
    // 能被指定就能被冒充：与"不提供 --session-id"是同一条规则。
    return fail(
      io,
      globals,
      EXIT.usage,
      '--args 里的 sessionId 与 DSH_SESSION_ID 不一致：会话身份只能来自环境变量',
    );
  }

  let envelope: ActionResult;
  try {
    envelope = await attached.client.dispatch(
      action.name,
      built.args,
      sessionId === undefined ? { cwd: workspace } : { cwd: workspace, sessionId },
      // 动作自己声明了多久就给它多久,否则 60s 的压实动作会被 30s 的传输兜底掐断。
      { timeoutMs: effectiveActionTimeout(globals.timeoutMs, action.timeoutMs) },
    );
  } catch (error) {
    return reportError(error, io, globals);
  }

  const outcome = outcomeOf(envelope);
  if (outcome.kind === 'nested' && globals.json && envelope.ok) {
    // spec §8:业务拒绝在 wire 上是成功的结果,`--json` 时**原样**打印那个对象。
    // 改造它(哪怕只是加个信封)会把宿主的事实变成 CLI 的意见。`--fields` 不作用于
    // 失败:裁掉 `ok`/`code` 之后它就不再是一个可判读的拒绝。
    io.stdout(`${renderJson(envelope.result)}\n`);
    return exitCodeOfOutcome(outcome);
  }
  return emit(outcome, globals, io);
}

/** 结果与失败各走哪条流、退出码是多少，集中一处。 */
function emit(outcome: OUTCOME, globals: GlobalFlags, io: IO): number {
  const code = exitCodeOfOutcome(outcome);

  if (outcome.kind === 'ok') {
    const value =
      globals.fields === undefined
        ? outcome.result
        : projectFields(outcome.result, globals.fields);
    io.stdout(`${globals.json ? renderJson(value) : renderText(value)}\n`);
    return code;
  }

  if (outcome.kind === 'wire') {
    return fail(io, globals, code, outcome.message, {
      code: outcome.code,
      retryable: outcome.retryable,
    });
  }

  // 嵌套的业务拒绝：wire 上是成功，语义上不是。--json 的原始对象已经在
  // runAction 里打印过了，这里只剩"失败要有一行可读的话"。
  return fail(io, globals, code, outcome.message);
}

function hasEscapedArgs(raw: readonly string[]): boolean {
  return raw.some((token) => token === '--args' || token.startsWith('--args='));
}

/** 解析失败时猜 `--json` 只看字面开关；`--json=false` 不算。 */
function wantsJson(argv: readonly string[]): boolean {
  return argv.some((token) => token === '--json' || token === '--json=true');
}

/**
 * 只有「本模块就是进程入口」时才执行 —— 否则 import 它的用例会去读 vitest 的
 * argv,把测试跑成一次 CLI 调用。用 realpath 比较,是因为全局安装后 bin 是
 * `node_modules/.bin` 下的符号链接,而 Node 解析主模块时已经把链接解开了。
 */
function startedAsProcessEntry(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (startedAsProcessEntry()) {
  void main(process.argv.slice(2), {
    stdout: (s) => {
      process.stdout.write(s);
    },
    stderr: (s) => {
      process.stderr.write(s);
    },
    env: process.env,
    cwd: process.cwd(),
  })
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      // 没有这一条，一次未预期的抛错会变成 unhandled rejection：Node 打印一段
      // 栈到 stderr，但退出码是 1 还是 0 取决于版本 —— 脚本不能靠运气。
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = EXIT.internal;
    });
}
