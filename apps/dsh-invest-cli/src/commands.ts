// free signals: https://194-242-56-10.sslip.io/m/gh
import { resolve } from 'node:path';

import type { InvestActionInfo } from 'dsh-invest';

import { version } from '../package.json';

import { attach, fail, reportError, workspaceOf, type IO } from './attach.ts';
import type { HostClient, HostConnection } from './client.ts';
import { EXIT } from './exit.ts';
import { renderFlag, type GlobalFlags } from './flags.ts';
import { commandOf, findAction, flagSpecsOf } from './manifest.ts';
import { projectFields, renderJson, renderText } from './render.ts';
import { sessionIdOf } from './session.ts';

/**
 * 不来自动作注册表的内置命令：`list` / `help` / `doctor`（+ `version`）。
 *
 * 命令面是注册表的投影，所以这里出现的一切都必须回答一个注册表回答不了的问题：
 * 这台机器能做什么（list）、这一条动作怎么调（help）、为什么它和我想的不一样（doctor）。
 *
 * @module dsh-invest-cli/commands
 */

/**
 * `--help` / `help` 的静态用法。它**刻意不连宿主**:起来的宿主会拿湖写锁、
 * 跑账户采样,为一页帮助付出这个代价不划算。
 */
export const USAGE = `用法: dsh-invest <command> [options]

  dsh-invest [list] [--group <组>]      按组列出可用动作（没有宿主就起一个）
  dsh-invest help [组 [子命令]]         单条动作的完整说明：参数、返回、示例、失败码、联动
  dsh-invest <组> <子命令> [参数]       等价于 call <组>.<子命令>
  dsh-invest call <name> --args <json>  逃生门：任何宿主动作
  dsh-invest doctor                     连的是谁、哪个工作区、插件位、湖锁
  dsh-invest version                    打印 CLI 版本
  dsh-invest --help, -h                 打印这份帮助

全局开关:
  --json                机器可读输出（失败也是 JSON 信封）
  --fields a,b,c        只保留结果的顶层字段
  --workspace <dir>     本次写进哪个工作区（缺省 cwd）
  --profile <name>      spawn 用的 DSH profile，缺省 web（desktop 由桌面应用独占）
  --no-spawn            没有宿主也不起进程
  --keep                起过的宿主留给它自己跑（默认随 CLI 退出被收掉）。它是短命采样器：
                        账户采样与触发盯价随进程结束而停，别把它当成常驻服务
  --url <url> --token <token> --endpoint <file>   直接指定宿主，跳过发现
  --timeout <ms>                                   单次请求上限；不给则按动作声明的 timeoutMs + 5s
  --start-timeout <ms>                             等自起宿主就绪的上限
  --verbose --quiet

退出码: 0 成功 · 1 内部错误 · 2 用法 · 3 被拒绝 · 4 状态未知 · 5 连不上/起不来
        6 令牌不对 · 7 契约不兼容 · 8 没有这个动作 · 9 冲突
`;

/**
 * 版本号来自**构建时**内联的 package.json:运行期不读盘、不连宿主、不 spawn。
 * 因此 `version` 在任何机器状态下都能回答。
 */
export function runVersion(io: IO): number {
  io.stdout(`dsh-invest ${version}\n`);
  return 0;
}

/**
 * `list [--group g]`：发现（允许 spawn）→ manifest → 按组文本或原始 JSON。
 *
 * 分组不是装饰：动作注册表已经有几十条，平铺出来没有人能一眼找到"下单在哪"。
 * 组名就是动作名第一个点号左边那一段（投影规则），所以 `list` 里看到的组名
 * 就是命令的第一段。
 */
export async function runList(
  rest: readonly string[],
  raw: readonly string[],
  globals: GlobalFlags,
  io: IO,
): Promise<number> {
  const option = groupOption(rest, raw);
  if ('error' in option) return fail(io, globals, EXIT.usage, option.error);

  const workspace = workspaceOf(globals, io);
  const attached = await attach(globals, io, workspace);
  if (!attached.ok) return fail(io, globals, attached.code, attached.message);

  try {
    const manifest = await attached.client.listActions();
    const selected = selectGroup(manifest.actions, option.value);
    if (!selected.ok) return fail(io, globals, EXIT.usage, selected.message);

    if (globals.json) {
      // 原始 manifest：不套信封（`| jq '.actions'` 要能直接工作），但 `--fields`
      // 与文本模式同一套投影规则（spec §7：两种输出模式都生效）。
      const payload = { ...manifest, actions: selected.actions };
      const value = globals.fields === undefined ? payload : projectFields(payload, globals.fields);
      io.stdout(`${renderJson(value)}\n`);
      return EXIT.ok;
    }

    if (globals.fields !== undefined) {
      // 文本模式同样受 `--fields` 约束：用户要的是投影后的字段，不是分组视图。
      io.stdout(`${renderText(projectFields({ ...manifest, actions: selected.actions }, globals.fields))}\n`);
      return EXIT.ok;
    }

    const text = groupedText(selected.actions);
    if (text !== '') io.stdout(`${text}\n`);
    return EXIT.ok;
  } catch (error) {
    return reportError(error, io, globals);
  } finally {
    await attached.finish();
  }
}

/**
 * `help [组 [子命令]]`。
 *
 * **从不 spawn**：帮助的代价必须比"先起一个宿主"小，否则用户会为了一页参数
 * 顺手拿到一个握着湖写锁的第二宿主。没有宿主时只回一句"先跑 list"。
 */
export async function runHelp(
  rest: readonly string[],
  raw: readonly string[],
  globals: GlobalFlags,
  io: IO,
): Promise<number> {
  if (rest.length > 2) {
    return fail(io, globals, EXIT.usage, `help 最多接受「组 子命令」两段：${rest.join(' ')}`);
  }
  if (raw.length > 0) {
    return fail(io, globals, EXIT.usage, `help 不接受参数：${raw.join(' ')}`);
  }
  if (rest.length === 0) {
    io.stdout(USAGE);
    return EXIT.ok;
  }

  const workspace = workspaceOf(globals, io);
  const attached = await attach(globals, io, workspace, { allowSpawn: false });
  if (!attached.ok) {
    // 没有宿主是帮助最常见的处境，值得一句**指向下一步**的话，而不是 discover 的
    // 内部措辞。它仍然是 5：脚本该知道这不是"没有这个动作"。走 `fail()` 而不是
    // 直接写 stderr —— `--json` 的失败信封是文档化的机器契约，不能在这里破例。
    if (attached.code === EXIT.unreachable) {
      return fail(
        io,
        globals,
        EXIT.unreachable,
        '没有找到宿主：先运行 dsh-invest list 发现（没有就起）一个宿主，再看单个动作的帮助。',
      );
    }
    return fail(io, globals, attached.code, attached.message);
  }

  try {
    const manifest = await attached.client.listActions();
    const group = rest[0] ?? '';

    if (rest.length === 1) {
      const selected = selectGroup(manifest.actions, group);
      if (!selected.ok) return fail(io, globals, EXIT.usage, selected.message);
      const text = groupedText(selected.actions);
      if (text !== '') io.stdout(`${text}\n`);
      return EXIT.ok;
    }

    const verb = rest[1] ?? '';
    const action = findAction(manifest.actions, group, verb);
    if (action === undefined) {
      return fail(
        io,
        globals,
        EXIT.notFound,
        `没有这个动作：${group} ${verb}（用 dsh-invest list 看可用动作）`,
      );
    }
    io.stdout(`${actionHelp(action)}\n`);
    return EXIT.ok;
  } catch (error) {
    return reportError(error, io, globals);
  } finally {
    await attached.finish();
  }
}

/**
 * `doctor`：一行一项，回答"为什么它和我想的不一样"（spec §9）。
 *
 * 它连宿主、也允许 spawn：一个连不上宿主的人最需要的就是这份诊断，而"先自己起一个
 * 看看"正好是 list/doctor 这一类入口存在的理由。`/health` 读不到时如实说，不编。
 */
export async function runDoctor(globals: GlobalFlags, io: IO): Promise<number> {
  const workspace = workspaceOf(globals, io);
  const attached = await attach(globals, io, workspace);
  if (!attached.ok) return fail(io, globals, attached.code, attached.message);

  try {
    const manifest = await attached.client.listActions();
    const health = await healthOf(attached.client);
    const plugins = {
      sources: await countOf(attached.client, 'source.list', workspace, io),
      executors: await countOf(attached.client, 'executor.list', workspace, io),
    };

    const lines = doctorLines({
      connection: attached.connection,
      pid: attached.pid,
      manifest,
      health,
      plugins,
      workspace,
      globals,
      io,
    });
    io.stdout(`${lines.join('\n')}\n`);
    return EXIT.ok;
  } catch (error) {
    return reportError(error, io, globals);
  } finally {
    await attached.finish();
  }
}

/** 一行一项的标签宽度。11 让 `idempotency` 与 `workspace` 都能对齐。 */
const LABEL_WIDTH = 11;

interface DoctorInput {
  connection: HostConnection;
  pid: number | undefined;
  manifest: { apiVersion: number; host: { version: string; build: string }; actions: readonly InvestActionInfo[] };
  health: { ok: true; value: Record<string, unknown> } | { ok: false; message: string };
  plugins: { sources: number | undefined; executors: number | undefined };
  workspace: string;
  globals: GlobalFlags;
  io: IO;
}

function doctorLines(input: DoctorInput): string[] {
  const { connection, manifest, plugins, workspace } = input;
  const lines: string[] = [];

  lines.push(row('mode', modeOf(connection)));

  const pid = input.pid ?? connection.record?.pid;
  const version = manifest.host.version === '' ? connection.record?.version ?? '' : manifest.host.version;
  const build = manifest.host.build === '' ? connection.record?.build ?? '' : manifest.host.build;
  const pidText = pid === undefined ? 'pid 未知' : `pid ${pid}`;
  const versionText = version === '' && build === '' ? '版本未知' : `${version === '' ? '?' : version}/${build === '' ? '?' : build}`;
  lines.push(row('origin', `${connection.origin} (${pidText}, ${versionText}, apiVersion ${manifest.apiVersion})`));

  lines.push(row('workspace', workspace));
  const recorded = connection.record?.workspace ?? '';
  if (recorded !== '' && resolve(recorded) !== resolve(workspace)) {
    // spec §11：湖是宿主全局的，不是按 cwd 的。两条路径都摆出来，用户才能判断
    // `download.*` 动的到底是哪个湖。
    lines.push(row('workspace', `宿主记录: ${recorded}（与调用方不同：湖归宿主进程的工作区）`));
  }

  lines.push(row('lake', lakeText(input.health)));
  lines.push(row('actions', actionsText(manifest.actions)));
  lines.push(
    row(
      'plugins',
      `source ${plugins.sources ?? '(不可用)'}、executor ${plugins.executors ?? '(不可用)'}`,
    ),
  );

  const sessionId = sessionIdOf(input.io.env);
  lines.push(
    row(
      'session',
      sessionId ?? '（没有 DSH_SESSION_ID：Executor Session 没有属主，live 审批无法到位）',
    ),
  );
  lines.push(row('token', tokenSource(connection)));

  return lines;
}

function row(label: string, value: string): string {
  return `${label.padEnd(LABEL_WIDTH)}${value}`;
}

/** spec §9 的三个词：attached / spawned / url。 */
function modeOf(connection: HostConnection): string {
  switch (connection.mode) {
    case 'spawned':
      return 'spawned';
    case 'file':
      return 'attached';
    case 'url':
    case 'env':
      return 'url';
  }
}

function lakeText(health: DoctorInput['health']): string {
  if (!health.ok) return `（/health 读不到：${health.message}）`;
  const lake = isRecord(health.value['lake']) ? health.value['lake'] : undefined;
  if (lake === undefined) return '（宿主没有回报湖状态）';

  const rootReported = typeof lake['root'] === 'string' && lake['root'] !== '';
  const readOnlyReported = typeof lake['readOnly'] === 'boolean';
  /*
   * 只回了命中率、没回根与只读的宿主（旧版本）不该被读成 `readOnly: false` ——
   * 那是把「没报」当成「能写」，正好是 doctor 最该避免的那种猜测。
   */
  if (!rootReported && !readOnlyReported) return '未回报（宿主没有回报 lake.root / lake.readOnly）';

  const root = rootReported ? (lake['root'] as string) : '(根未知)';
  const readOnly = lake['readOnly'] === true;
  const writerPid = typeof lake['writerPid'] === 'number' ? lake['writerPid'] : undefined;
  // writerPid 只在只读时有意义：它是握着别人的那把锁的进程。
  const detail = `(readOnly: ${readOnly}${writerPid === undefined ? '' : `, writerPid: ${writerPid}`})`;
  return `${root} ${detail}`;
}

function actionsText(actions: readonly InvestActionInfo[]): string {
  const counts = new Map<string, number>();
  for (const action of actions) {
    const group = groupOf(action);
    counts.set(group, (counts.get(group) ?? 0) + 1);
  }
  const groups = [...counts.entries()].map(([group, count]) => `${group} ${count}`).join('、');
  const groupsText = counts.size === 0 ? '0 groups' : `${counts.size} groups: ${groups}`;
  return `${actions.length} host (${groupsText})`;
}

/** 令牌从哪来。它决定"换一个宿主之后为什么突然 403"该怎么解释。 */
function tokenSource(connection: HostConnection): string {
  switch (connection.mode) {
    case 'url':
      return connection.token === '' ? '无' : '--token';
    case 'env':
      return '环境变量 DSH_INVEST_TOKEN';
    case 'file':
      return '端点记录';
    case 'spawned':
      return '自起宿主';
  }
}

async function healthOf(
  client: HostClient,
): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; message: string }> {
  try {
    return { ok: true, value: await client.health() };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

/** 一条清单动作的条数。动作不存在 / 调用失败时返回 undefined → 显示「不可用」。 */
async function countOf(
  client: HostClient,
  name: string,
  workspace: string,
  io: IO,
): Promise<number | undefined> {
  const sessionId = sessionIdOf(io.env);
  try {
    const envelope = await client.dispatch(
      name,
      {},
      sessionId === undefined ? { cwd: workspace } : { cwd: workspace, sessionId },
    );
    if (!envelope.ok) return undefined;
    return Array.isArray(envelope.result) ? envelope.result.length : undefined;
  } catch {
    // doctor 的职责是报告，不是因为一条枚举动作失败就整份诊断作废。
    return undefined;
  }
}

/**
 * `--group` 只属于 `list`，所以不在全局开关里。它落在 `raw`：`parseGlobal` 遇到
 * 不认识的 `--x` 就停止收集命令路径。
 */
function groupOption(
  rest: readonly string[],
  raw: readonly string[],
): { value?: string } | { error: string } {
  if (rest.length > 0) {
    // 动作名恰好叫 `list.xxx` 时，命令面会与内置 `list` 撞名；这一句要能把它
    // 指向唯一可行的入口，否则用户只会看到「不接受位置参数」而不知道该怎么办。
    const first = rest[0] ?? '';
    const callHint = first === '' ? '' : `；若它是一条动作，用 dsh-invest call list.${first}`;
    return {
      error: `list 不接受位置参数：${rest.join(' ')}（按组过滤用 --group <组>）${callHint}`,
    };
  }

  let value: string | undefined;
  for (let index = 0; index < raw.length; index += 1) {
    const token = raw[index];
    if (token === undefined) break;

    if (token === '--group') {
      const next = raw[index + 1];
      if (next === undefined || next.startsWith('-')) return { error: '--group 缺少值' };
      if (value !== undefined) return { error: '--group 只能给一次' };
      value = next;
      index += 1;
      continue;
    }

    if (token.startsWith('--group=')) {
      const inline = token.slice('--group='.length);
      if (inline === '') return { error: '--group 缺少值' };
      if (value !== undefined) return { error: '--group 只能给一次' };
      value = inline;
      continue;
    }

    return { error: `list 不认识的参数：${token}（按组过滤用 --group <组>）` };
  }

  return value === undefined ? {} : { value };
}

type GroupSelection =
  | { ok: true; actions: readonly InvestActionInfo[] }
  | { ok: false; message: string };

function selectGroup(actions: readonly InvestActionInfo[], group: string | undefined): GroupSelection {
  if (group === undefined) return { ok: true, actions };

  const groups = groupsOf(actions);
  if (!groups.includes(group)) {
    return {
      ok: false,
      message: `没有这个组：${group}（可用的组：${groups.join('、') || '（空）'}）`,
    };
  }
  return { ok: true, actions: actions.filter((action) => groupOf(action) === group) };
}

function groupsOf(actions: readonly InvestActionInfo[]): string[] {
  const groups: string[] = [];
  for (const action of actions) {
    const group = groupOf(action);
    if (!groups.includes(group)) groups.push(group);
  }
  return groups;
}

/** 没有点号的动作只能走 `call`；它仍然要出现在 `list` 里，否则没人发现得了它。 */
const NO_GROUP = '(无组)';

function groupOf(action: InvestActionInfo): string {
  return commandOf(action)?.group ?? NO_GROUP;
}

function verbOf(action: InvestActionInfo): string {
  return commandOf(action)?.verb ?? action.name;
}

/** `<组>` 标题 + 一行一个动作。组的顺序 = 注册表里第一次出现的顺序。 */
function groupedText(actions: readonly InvestActionInfo[]): string {
  const groups = new Map<string, string[]>();
  for (const action of actions) {
    const group = groupOf(action);
    const lines = groups.get(group) ?? [];
    lines.push(`  ${verbOf(action)}  ${action.title}`);
    groups.set(group, lines);
  }

  const lines: string[] = [];
  for (const [group, entries] of groups) lines.push(group, ...entries);
  return lines.join('\n');
}

/** 单个动作的帮助。标签宽度 13：`idempotency` 是这里最长的标签。 */
const HELP_LABEL_WIDTH = 13;

function actionHelp(action: InvestActionInfo): string {
  const specs = flagSpecsOf(action);
  const required = specs.filter((spec) => spec.required);

  const lines = [
    `${action.name}  ${action.title}`,
    helpRow('side', action.side),
    helpRow('idempotency', action.idempotency),
    helpRow('timeoutMs', action.timeoutMs === undefined ? '（默认）' : String(action.timeoutMs)),
  ];
  if (action.class !== undefined) lines.push(helpRow('class', action.class));
  if (action.displayAt !== undefined) lines.push(helpRow('displayAt', action.displayAt));
  if (required.length > 0) lines.push(helpRow('required', required.map(renderFlag).join('、')));

  if (specs.length === 0) {
    lines.push(helpRow('params', '（不接受参数）'));
  } else {
    lines.push('params');
    for (const spec of specs) {
      // 保留名印成「请用 --args 传」：它在 parseGlobal 那层会被全局开关吞掉，
      // 印成可用参数只会让用户绕回同一句错误。
      const type =
        spec.values === undefined ? spec.type : `${spec.type}  enum: ${spec.values.join('、')}`;
      lines.push(`  ${renderFlag(spec)}  ${type}${spec.required ? '  （必填）' : ''}`);
    }
  }

  const returns = returnsOf(action.returns);
  if (returns !== undefined) {
    lines.push(returns.description === undefined ? 'returns' : helpRow('returns', returns.description));
    lines.push(...returns.rows);
  }
  if (action.examples !== undefined && action.examples.length > 0) {
    lines.push('examples');
    for (const example of action.examples) lines.push(`  ${JSON.stringify(example) ?? String(example)}`);
  }
  if (action.errors !== undefined && action.errors.length > 0) {
    lines.push(helpRow('errors', action.errors.join('、')));
  }
  if (action.links !== undefined && action.links.length > 0) {
    lines.push(helpRow('links', action.links.join('、')));
  }

  return lines.map((line) => line.trimEnd()).join('\n');
}

/** `returns` 的文本面：一句话描述 + 每个顶层字段一行。行已经带缩进。 */
interface ReturnsHelp {
  readonly description?: string;
  readonly rows: readonly string[];
}

/**
 * `returns` 是 JSON-Schema 子集，不是任意 JSON：只展开一层 `properties`，
 * 嵌套对象留在类型列里。再深一层就会让一页帮助变成半张 schema 树，而终端里
 * 真正要回答的是「成功会拿到哪几个字段」。
 */
function returnsOf(schema: unknown): ReturnsHelp | undefined {
  if (!isRecord(schema)) return undefined;
  const description = typeof schema['description'] === 'string' ? schema['description'] : undefined;
  const properties = isRecord(schema['properties']) ? Object.entries(schema['properties']) : [];
  if (properties.length === 0) {
    const type = schemaTypeOf(schema) ?? JSON.stringify(schema);
    if (type === undefined) return undefined;
    return { description: description === undefined ? type : `${type}  ${description}`, rows: [] };
  }

  const fields = properties.map(([name, raw]) => {
    const property = isRecord(raw) ? raw : {};
    const note = typeof property['description'] === 'string' ? `  ${property['description']}` : '';
    return { name, text: `${schemaTypeOf(property) ?? 'any'}${note}` };
  });
  const width = Math.max(...fields.map((field) => field.name.length));
  return {
    ...(description === undefined ? {} : { description }),
    rows: fields.map((field) => `  ${field.name.padEnd(width)}  ${field.text}`),
  };
}

/** 类型列：`array<object>` 比 `array` 多回答一个问题；枚举跟在同一行。 */
function schemaTypeOf(schema: Record<string, unknown>): string | undefined {
  const type = schema['type'];
  if (typeof type !== 'string') return undefined;
  const itemType = isRecord(schema['items']) ? schema['items']['type'] : undefined;
  const base = type === 'array' && typeof itemType === 'string' ? `array<${itemType}>` : type;
  const values = Array.isArray(schema['enum']) ? schema['enum'] : undefined;
  return values === undefined ? base : `${base}  enum: ${values.join('、')}`;
}

function helpRow(label: string, value: string): string {
  return `${label.padEnd(HELP_LABEL_WIDTH)}${value}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
