// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `invest_action` —— agent 能看到的唯一工具。
 *
 * 做法刻意朴素:参数只有 `{ name, args }`,其余全靠 `list_actions` 在运行期发现。
 * 这样加一个能力不需要改工具描述,也就不需要让模型重新学会一个工具。
 *
 * @module dsh-invest/host/actions/tool
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import {
  failure,
  type ActionErrorCode,
  type ActionResult,
  type ActionRunContext,
  type InvestActionInfo,
} from '../../shared/actions.ts';
import { createLogger, type InvestLogger } from '../../shared/log.ts';
import { investDir } from '../paths.ts';
import type { ActionManifest, Broker, EnsurePageOutcome } from './broker.ts';

/** 工具渲染出的一段文本;形状对齐宿主的 content block。 */
export interface ToolContentBlock {
  readonly type: 'text';
  readonly text: string;
}

/**
 * 宿主 `ToolRunContext` 的最小结构切面。
 *
 * 只读两个字段:`exec.agent.session.header.cwd` 与 `exec.agent.session.id`。
 * `header.cwd` 是**唯一**正确的工具侧工作区来源 —— 进程 cwd 在 Desktop 下常常是
 * home,把它当工作区会让文件落在用户主目录。`session.id` 是路由客户端动作的依据:
 * 同一进程里可以同时开着多个会话的页面,请求只能回到**发起调用的那个会话**。
 *
 * 形状与 `dsh-session` 一致:Session 的 `id` 是 branded string,`header.cwd` 是
 * 宿主创建会话时校验过的绝对路径。注意 `id` 不在 header 里(header 上的同名字段
 * 也是 `id`,没有 `header.sessionId`)。
 */
export interface ToolRunContextLike {
  readonly agent?: {
    readonly session?: {
      readonly id?: unknown;
      readonly header?: {
        readonly cwd?: unknown;
      };
    };
  };
  /** 宿主工具回合的取消信号(见 ToolRunContext)。 */
  readonly signal?: unknown;
}

/** 宿主 tools 服务要求的工具定义(只写本包用得到的部分)。 */
export interface InvestActionToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
  readonly output: {
    readonly schema: Record<string, unknown>;
    /** 宿主按 `render(本次工具参数, 执行结果)` 调用(见 dsh-tools 的 tool 执行面)。 */
    render(args: unknown, value: unknown): readonly ToolContentBlock[];
  };
  /** 宿主按 `execute(本次工具参数, ToolRunContext)` 调用。 */
  execute(args: unknown, exec?: ToolRunContextLike): Promise<ActionResult>;
}

/**
 * 从工具执行上下文里取出调用方会话的工作区与会话 id。
 * @param exec - 宿主给的 `ToolRunContext`(测试里可以是结构替身)。
 * @returns 去掉非法值之后的运行上下文。
 */
export function actionContextOf(exec: ToolRunContextLike | undefined): ActionRunContext {
  const cwd = exec?.agent?.session?.header?.cwd;
  const sessionId = exec?.agent?.session?.id;
  const signal = exec?.signal;
  const hasCwd = typeof cwd === 'string' && cwd.trim() !== '';
  const hasSession = typeof sessionId === 'string' && sessionId.trim() !== '';
  // 跨 realm 的 AbortSignal 形状判定:只认 aborted + addEventListener,不 `instanceof`。
  const hasSignal = typeof signal === 'object' && signal !== null
    && typeof (signal as { aborted?: unknown }).aborted === 'boolean'
    && typeof (signal as { addEventListener?: unknown }).addEventListener === 'function';
  if (!hasCwd && !hasSession && !hasSignal) return {};
  return {
    ...(hasCwd ? { cwd: cwd as string } : {}),
    ...(hasSession ? { sessionId: sessionId as string } : {}),
    ...(hasSignal ? { signal: signal as AbortSignal } : {}),
  };
}

/** 工具注册面。结构类型:本包不依赖宿主的 tools 包(见 COMPATIBILITY)。 */
export interface ToolsLike {
  /** 注册一个工具,返回幂等 disposer。 */
  register(tool: InvestActionToolDefinition): () => void;
}

/** 工具的调用参数。 */
export interface InvestActionArgs {
  /** 动作名。 */
  readonly name: string;
  /** 动作参数;缺省 `{}`。 */
  readonly args?: Record<string, unknown>;
}

/** 工具名 —— 面向 agent 的常量,改它等于换接口。 */
export const TOOL_NAME = 'invest_action';

/**
 * 工具描述。
 *
 * `name` 里混着两类东西:**元操作**(发现/查看)与**正常动作**(真正做事)。不把这条
 * 说清,模型会以为 `view_action` 是某个业务动作,或者反过来去猜业务动作的参数。
 * 所以描述按「元操作 → 正常动作 → 执行面/失败」三段写,并且只承诺清单里能查到的东西。
 */
export const TOOL_DESCRIPTION =
  '调用 dsh-invest 的一个动作或元操作。参数只有 name 与 args。\n'
  + '1) 元操作(只发现,不执行):\n'
  + '· list_actions —— 发现动作。不带 query 时只回索引(动作名按前缀分组,不含参数 schema);args.query 是不区分大小写的正则,匹配动作名与标题,命中项带完整参数 schema(如 {"query":"executor|会话"})。只有显式给的 args.auto_open_path 才会动窗口,把面板停在 chart / watchlist / strategy 或插件页;不带它只读清单,不打开面板。客户端动作只在画着本会话的页面 ready 后出现,需要它们时带 auto_open_path。\n'
  + '· view_action —— 读一个动作的完整参数 schema、示例与副作用;args.name 是动作名(如 chart.run_script)。索引里看不出参数时用它,不要猜参数名。\n'
  + '2) 其余 name 都是正常动作调用:args 按该动作的 schema 填;先 list_actions / view_action 查清楚,不要猜参数名。\n'
  + '· 每个动作带 returns(成功结果形状)、examples(可照抄的参数)、links(联动:下一步常接哪个动作);错误码在 errors 里。\n'
  + '执行面:动作默认在后台执行,不需要打开面板。class=render(截图类)必须由画着本会话的页面执行;class=display 只把结果建议到某个页面。\n'
  + '返回:成功是 完成(...);业务拒绝是 未完成(code);工具/路由失败是 失败(code):说明。bad-args / action-unknown 按提示修正;client-unavailable / blocked-session 不要连环重试;timeout 先读状态确认,不要直接重试。\n'
  + '本部署可能在末尾追加动作分组说明;具体动作与参数仍以 list_actions / view_action 为准。';

/**
 * 把注册表注入的分组说明拼到工具描述末尾。
 * @param hints - 注册表里的说明(已按注册顺序去重)。
 * @returns 完整描述。
 */
export function toolDescriptionWithHints(hints: readonly string[]): string {
  const lines = hints.map((hint) => hint.trim()).filter((hint) => hint !== '');
  if (lines.length === 0) return TOOL_DESCRIPTION;
  return `${TOOL_DESCRIPTION}\n\n本部署注入的动作说明:\n${lines.map((hint) => `· ${hint}`).join('\n')}`;
}

/** 每个失败码的一句人话。类型保证封闭集合里一个都不缺。 */
const FAILURE_LINES: Readonly<Record<ActionErrorCode, string>> = {
  'bad-args': '参数不合法,请按 list_actions 里的 args 修正后重试',
  'action-unknown': '没有这个动作,先调用 list_actions 看看有哪些',
  'client-unavailable': '这类动作只能在画着本会话的页面上渲染(截图这类),后台无法复现;请让用户打开该会话的面板,其余动作不需要页面',
  'ui-not-ready': '目标页面还没就绪',
  'unknown-path': '这个部署里没有该路径,请从 paths 里选一个',
  timeout: '动作超时,状态未知:可能已经生效,请先读 revision 确认,不要直接重试',
  'engine-missing': '没有注册这个语言的指标引擎,请安装指标引擎或换一条路径',
  'data-unavailable': '行情暂时取不到(限速或上游故障),过一会儿再试;或者先按消息修数据源/换标的',
  'script-error': '脚本/动作执行失败,请按消息里的位置修正',
  'strategy-in-use': '这条策略挂在另一个会话上,先按消息里的指引征得人同意再接管',
  'stale-revision': '要改的文档已经不是最新版本,请重读后在新版本上重做',
  superseded: '当前页面已被另一个标签页接管,请交给人工处理',
  'blocked-session': '面板归另一个会话的前台所有;不要重试,把这件事交给用户',
  'not-implemented': '这个动作尚未实现,不要重试',
  'read-only': '行情湖以只读模式打开(另一个实例正在写);读可以,写不行,不要重试',
};

/**
 * 没给 `auto_open_path` 时,本会话没有就绪页面的那句提醒。
 *
 * 发现默认只读:动窗口必须由调用方显式要求。客户端动作只在页面 ready 之后才进清单,
 * 所以这里补一句「清单里少的是哪一块、要它该怎么做」;不写就成了「没列出来 = 没有
 * 这个能力」,agent 会绕开能力或干脆说做不到。
 * @param manifest - 本次清单。
 * @returns 一句可读的提醒;页面已就绪时 undefined。
 */
function closedPanelReminder(manifest: ActionManifest): string | undefined {
  if (manifest.client.path !== undefined) return undefined;
  return '本会话没有就绪的 dsh-invest 页面,客户端动作(截图这类 render 动作)不在清单里。'
    + '需要它们时再调一次 list_actions 并带 auto_open_path(例如 {"auto_open_path":"chart"}),'
    + '只有那一步才会打开右侧栏。'
    + '宿主动作(账户/策略/执行会话/图表文档与脚本/下单/设置/行情读取)照常可用,不需要页面,'
    + '也不要据此判断「这台机器不能交易」。';
}

/**
 * 面板没打开时附在清单后面的那句提醒。
 *
 * 只写三件事:哪一步没成、哪些能力仍然可用、下一步该做什么。刻意不提失败码 ——
 * 这次调用没有失败,写成失败会让 agent 去修一个并不存在的错误。
 *
 * 从「动作分三类」之后,这句话的重心变了:面板没开**不等于**动作做不了。宿主动作
 * (账户/策略/Executor Session/图表文档/设置)完全不需要页面,而 `chart.*` 的文档与脚本动作也
 * 已经在宿主侧。只有截图这类 `render` 动作真的需要一张画着本会话的页面。所以这里
 * 绝不叫人为了「能调动作」去切窗口 —— 那会把一个可选的前端展示说成前置条件。
 *
 * 「请用户手动打开」仍然放在**重试之后**:list_actions 自己会去开面板,一次没开成
 * 多半是页面还在加载;让 agent 立刻把这句话转告用户,会把「正在开」说成「开不了」。
 * @param target - 请求停在哪个路径;省略 = 「面板可见就行」。
 * @param outcome - 代理给的失败原因(带类别,决定上面那句该说哪件)。
 * @returns 一句可读的提醒。
 */
function autoOpenReminder(target: string | undefined, outcome: EnsurePageOutcome): string {
  const where = target === undefined
    ? '右侧栏的 dsh-invest 面板没有打开'
    : `右侧栏的 dsh-invest 面板没有停在 ${target}`;
  const available = '宿主动作(账户/策略/执行会话/图表文档与脚本/下单/设置/行情读取)照常可用;';
  const renderOnly = '只有截图这类必须在页面里渲染的动作会失败(client-unavailable),'
    + '其余动作都不要页面、也不要前台。';
  if (outcome.opened === false && outcome.cause === 'foreground-elsewhere') {
    return `${where}(${outcome.reason})。`
      + available
      + renderOnly
      + '面板现在属于另一个会话的前台,但这**不是**你继续做事的条件:'
      + '不要为了让面板开在本会话去动用户的窗口 —— 直接调宿主侧动作即可'
      + '(它们会把状态落盘,用户打开界面就能看到)。'
      + '要看图时让用户自己决定要不要切到本会话;不要连着重试 list_actions,'
      + '也不要据此判断「这台机器不能交易」。';
  }
  if (outcome.opened === false && outcome.cause === 'foreign-session') {
    const who = outcome.sessions?.join('/');
    return `${where}(${outcome.reason})。`
      + available
      + renderOnly
      + `现在的页面自报的是${who === undefined ? '另一个会话' : `会话 ${who}`}。`
      + '不要为了这件事让用户切窗口:直接调宿主侧动作即可,'
      + '需要看图时由用户自己打开本会话的面板。';
  }
  const reason = outcome.opened === false ? outcome.reason : '';
  return `${where}(${reason})。`
    + available
    + renderOnly
    + '请先重试一次 list_actions(可带同一个 auto_open_path);连续失败再请用户手动打开'
    + '右侧栏的 dsh-invest tab。不要据此判断「这台机器不能交易」。';
}

/**
 * 把一次工具调用交给代理。
 * @param broker - 代理。
 * @param raw - 模型给的参数。
 * @param context - 本次调用的工作区上下文。
 * @returns 动作结果。
 */
export async function invoke(
  broker: Broker,
  raw: unknown,
  context?: ActionRunContext,
): Promise<ActionResult> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return failure('bad-args', '工具参数必须是对象');
  }
  const input = raw as Partial<InvestActionArgs>;
  if (typeof input.name !== 'string' || input.name.length === 0) {
    return failure('bad-args', '缺少动作名 name');
  }
  const args = input.args;
  if (args !== undefined && (typeof args !== 'object' || args === null || Array.isArray(args))) {
    return failure('bad-args', '动作参数 args 必须是对象');
  }
  if (input.name === 'list_actions') {
    /*
     * 发现默认是**只读**的:只有显式给了 `auto_open_path` 才动窗口。
     *
     * 用户只是想看看有哪些能力时,右侧栏不该跟着每次调用弹出来。这也把「打开面板」
     * 变成调用方的一次明确选择,而不是发现的副作用。
     *
     * 动窗口那一步**失败**也不能让发现失败 —— 侧栏开不出来时账户/策略/Executor
     * Session/下单全都照常,而一次失败会把 agent 逼到「交易做不了」的错误结论上。
     * 所以把失败写成 `reminder`:清单还是那份清单,只是多了一句「面板没开」。
     * 打开成功时不写 `reminder` —— 没有提醒本身就是「一切正常」。
     */
    const autoOpenPath = args?.auto_open_path;
    const target = typeof autoOpenPath === 'string' ? autoOpenPath : undefined;
    const rawQuery = args?.query;
    if (rawQuery !== undefined && typeof rawQuery !== 'string') {
      return failure('bad-args', 'query 必须是字符串形式的正则表达式,例如 {"query":"executor|会话"}');
    }
    const query = typeof rawQuery === 'string' ? rawQuery.trim() : '';
    let matcher: RegExp | undefined;
    if (query !== '') {
      try {
        matcher = new RegExp(query, 'i');
      } catch (error) {
        return failure(
          'bad-args',
          `query 不是合法的正则表达式:${query}(${error instanceof Error ? error.message : String(error)})`,
        );
      }
    }
    /*
     * 两层披露:
     *  · 裸调用只回**索引**(动作名按前缀分组),不带参数 schema —— 动作数已过百,
     *    正文里最占体积的就是 schema;索引让「有哪些能力」这一步保持便宜。
     *  · 带 query 才回命中动作的完整 schema:query 是正则,同时匹配名字与标题,
     *    agent 既能按域缩窄,也能用中文标题找能力。
     */
    const manifestBody = (manifest: ActionManifest): Record<string, unknown> => (matcher === undefined
      ? indexManifest(manifest)
      : boundedManifest(queryManifest(manifest, matcher, query), query));
    if (target === undefined) {
      const manifest = broker.manifest(context);
      const body = manifestBody(manifest);
      const reminder = broker.hasClient() ? closedPanelReminder(manifest) : undefined;
      return { ok: true, result: reminder === undefined ? body : { reminder, ...body } };
    }
    const ensured = await broker.ensurePage(target, context);
    // 清单在**摆好之后**取:页面刚 ready 时它就是新页面的自报,agent 不必再猜。
    const body = manifestBody(broker.manifest(context));
    if (ensured.opened) return { ok: true, result: body };
    /*
     * `reminder` 必须排在正文 **前面**:渲染层按预算截断(普通结果 4000;
     * 清单有自己的一档),清单越长越可能被截。写在最后等于写进被截掉的那一半 ——
     * agent 只会看到清单、看不到「面板没开」。
     */
    return {
      ok: true,
      result: { reminder: autoOpenReminder(target, ensured), ...body },
    };
  }
  if (input.name === 'view_action') {
    /*
     * 单条动作的**完整定义**。与 `list_actions` 共用同一份运行期清单 —— 任何
     * 另建一张目录的写法都会在「清单有、定义没有」时让模型以为动作不存在。
     *
     * 客户端动作只在页面 ready 后自报,所以面板没开时这里查不到它们。失败信息
     * 必须把这条说清楚,否则 `action-unknown` 会被读成「这个动作根本不存在」,
     * 而模型接下来会去发明一个替代动作。
     */
    const requested = args?.name;
    const target = typeof requested === 'string' ? requested.trim() : '';
    if (target === '') {
      return failure('bad-args', 'view_action 需要一个动作名,例如 {"name":"view_action","args":{"name":"chart.run_script"}}');
    }
    const manifest = broker.manifest(context);
    const action = manifest.actions.find((item) => item.name === target);
    if (action === undefined) {
      const clientHint = manifest.client.connected && manifest.client.path === undefined
        ? '该页面还没就绪,客户端动作此刻不在清单里;先调 list_actions 把面板打开后再查'
        : '先调 list_actions 查看可用动作名';
      return failure('action-unknown', `清单里没有这个动作:${target};${clientHint}`);
    }
    return { ok: true, result: actionDetailOf(action) };
  }
  return broker.dispatch(input.name, args ?? {}, context ?? {});
}

/**
 * 单个动作的完整定义,附一个按参数 schema 生成的调用示例。
 *
 * 示例只覆盖顶层 `required`:再往下猜就会造出一个看起来能跑、实际参数不对的
 * 调用。`view_action` 的用途是把**真实 schema** 交出去,不是替模型编参数。
 * @param action - 清单里的动作元数据。
 * @returns 可直接渲染的定义对象。
 */
export function actionDetailOf(action: InvestActionInfo): Record<string, unknown> {
  const exampleArgs = exampleArgsOf(action.args);
  return {
    ...action,
    ...(exampleArgs === undefined ? {} : { example: { name: action.name, args: exampleArgs } }),
  };
}

/**
 * 按 schema 的顶层 required 生成参数示例。
 * @param schema - 动作的 args schema。
 * @returns 示例参数;没有 required 时 undefined(不编造一个空示例)。
 */
function exampleArgsOf(schema: Record<string, unknown>): Record<string, unknown> | undefined {
  const required = schema['required'];
  if (!Array.isArray(required) || required.length === 0) return undefined;
  const properties = schema['properties'];
  const table = typeof properties === 'object' && properties !== null && !Array.isArray(properties)
    ? properties as Record<string, unknown>
    : {};
  const args: Record<string, unknown> = {};
  for (const key of required) {
    if (typeof key !== 'string' || key === '') continue;
    args[key] = placeholderOf(table[key]);
  }
  return Object.keys(args).length === 0 ? undefined : args;
}

/**
 * 一个字段的占位值。
 * @param property - 字段 schema。
 * @returns 默认值、枚举首项或按类型给的占位。
 */
function placeholderOf(property: unknown): unknown {
  if (typeof property !== 'object' || property === null || Array.isArray(property)) return '<value>';
  const schema = property as Record<string, unknown>;
  if (schema['default'] !== undefined) return schema['default'];
  const values = schema['enum'];
  if (Array.isArray(values) && values.length > 0) return values[0];
  switch (schema['type']) {
    case 'string': return '<string>';
    case 'number':
    case 'integer': return 0;
    case 'boolean': return false;
    case 'array': return [];
    case 'object': return {};
    default: return '<value>';
  }
}

/** 索引里的分组:同一前缀的动作名。 */
interface ActionGroup {
  readonly prefix: string;
  readonly count: number;
  readonly actions: readonly string[];
}

/** 裸调用返回的索引提示。写成一句话,agent 不用从字段名反推下一步。 */
const INDEX_HINT =
  '这是动作索引(只有动作名,没有参数 schema)。'
  + '用 {"name":"list_actions","args":{"query":"<正则>"}} 读某一组的完整参数 schema:'
  + 'query 不区分大小写,按动作名与标题做正则匹配,例如 "executor|会话";'
  + '单条完整定义用 {"name":"view_action","args":{"name":"<动作名>"}}。';

/**
 * 把清单压成索引:动作名按前缀分组,其余(schema/示例/返回形状/联动)一律不带。
 *
 * 这是清单的第一层。发现调用最常见的用途是「这台机器能做什么」,而不是「这个动作
 * 要哪些参数」;把 schema 放在第一层会让每次发现都背上一百多条参数定义。
 * @param manifest - 运行期清单。
 * @returns 索引正文,字段顺序把 `client` 放最前(渲染层可能截断)。
 */
function indexManifest(manifest: ActionManifest): Record<string, unknown> {
  const groups = new Map<string, string[]>();
  for (const action of manifest.actions) {
    const dot = action.name.indexOf('.');
    const prefix = dot <= 0 ? action.name : action.name.slice(0, dot);
    const names = groups.get(prefix);
    if (names === undefined) groups.set(prefix, [action.name]);
    else names.push(action.name);
  }
  const rows: ActionGroup[] = [...groups].map(([prefix, names]) => ({
    prefix,
    count: names.length,
    actions: names,
  }));
  return {
    client: manifest.client,
    indicatorEngines: manifest.indicatorEngines,
    actionCount: manifest.actions.length,
    hint: INDEX_HINT,
    groups: rows,
  };
}

/**
 * 按正则窄化清单,命中项保留完整定义。
 * @param manifest - 运行期清单。
 * @param matcher - 已编译的正则(带 `i`)。
 * @param query - 原始查询串,只用于提示文案。
 * @returns 命中清单;没有命中时附一句可操作的提示。
 */
function queryManifest(
  manifest: ActionManifest,
  matcher: RegExp,
  query: string,
): ActionManifest & { readonly hint?: string } {
  const actions = manifest.actions.filter((action) =>
    matcher.test(action.name) || matcher.test(action.title));
  if (actions.length > 0) return { ...manifest, actions };
  return {
    ...manifest,
    actions,
    hint: `没有动作匹配 /${query}/i;query 是正则,匹配动作名与标题。`
      + '换个更短的关键词,或先看裸清单里的分组名。',
  };
}

/** 普通结果正文最多带这么多字符;再长就截断,别把一次动作撑满模型上下文。 */
const MAX_RESULT_CHARS = 4000;

/**
 * 清单自己的预算。
 *
 * 清单是**发现机制**:动作数已经过百(参数 schema 占大头),按普通结果的 4000
 * 字符截,后半张清单(设置/图表/回测/下载/详情……)对 agent 根本不存在。这里给它
 * 一档能装下完整清单的预算;再长就让 agent 用 `query` 窄化,而不是静默丢动作。
 */
const MAX_MANIFEST_CHARS = 32_000;

/**
 * 一组命中超出预算时退回名字+标题,否则原样返回完整 schema。
 * @param manifest - 带 query 的清单。
 * @param query - 原始查询串,写进降级提示。
 * @returns 有界正文。
 */
function boundedManifest(
  manifest: ActionManifest & { readonly hint?: string },
  query: string,
): Record<string, unknown> {
  return JSON.stringify(manifest).length > MAX_MANIFEST_CHARS
    ? compactManifest(manifest, query)
    : { ...manifest };
}

/** 超预算时的降级清单:名字与标题保留,参数 schema 靠 `query` 按需读。 */
function compactManifest(
  manifest: ActionManifest,
  query?: string,
): Record<string, unknown> {
  return {
    ...manifest,
    actions: manifest.actions.map((action) => ({
      name: action.name,
      side: action.side,
      class: action.class,
      title: action.title,
      idempotency: action.idempotency,
      ...(action.displayAt === undefined ? {} : { displayAt: action.displayAt }),
    })),
    hint: '这一组超出单次渲染预算:上面只有动作名/标题/执行侧。'
      + (query === undefined ? '' : `把 query 的 /${query}/i 收窄,`)
      + '或用 {"name":"view_action","args":{"name":"<动作名>"}} 读单条。',
  };
}

/**
 * 把结果正文压成一段可读、有界的文本。
 * @param value - `ActionResult.result`。
 * @param maxChars - 本类结果的字符预算。
 * @returns 紧凑 JSON;序列化不了或过长时降级/截断。
 */
function preview(value: unknown, maxChars: number): string {
  let text: string;
  try {
    text = JSON.stringify(value) ?? String(value);
  } catch {
    // 循环引用之类:渲染不能把一次动作变成异常。
    text = String(value);
  }
  return text.length > maxChars
    ? `${text.slice(0, maxChars)}…(已截断)`
    : text;
}

/**
 * 业务拒绝的形状（订单门/风控/操作权回的都是它）。
 *
 * 这类结果是**工具调用成功、事情没成**：`ok:true` 只说明工具跑完了。渲染成
 * `完成({"ok":false,…})` 时，模型很容易只读开头就当成成功 —— 一次被风控拒掉的单
 * 会被它当成已成交。
 * @param value - `ActionResult.result`。
 * @returns 码与消息；不是业务拒绝时 undefined。
 */
function businessFailureOf(value: unknown): { code: string; message: string } | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as { ok?: unknown; code?: unknown; message?: unknown };
  if (record.ok !== false) return undefined;
  const code = typeof record.code === 'string' ? record.code : 'rejected';
  const message = typeof record.message === 'string' ? record.message : '';
  return { code, message };
}

/**
 * 把结果渲染成会话里的一行。
 *
 * 失败也要能读:用户看到的是句子,不是对象。这也是失败码存在的意义 ——
 * 渲染不需要猜,按码说话即可。成功则必须把结果正文带出去:只有 `render` 的输出
 * 会到达模型,`execute` 的返回值它看不见(否则 `list_actions` 等于没查)。
 * @param result - 动作结果。
 * @param maxChars - 正文预算;清单走 {@link MAX_MANIFEST_CHARS},其余走默认。
 * @returns 一行文本。
 */
export function renderResult(result: ActionResult, maxChars = MAX_RESULT_CHARS): string {
  if (result.ok) {
    const rejected = businessFailureOf(result.result);
    // 业务拒绝单独一种前缀：与 `失败(码)`（工具/路由层出错）分开，模型才分得清
    // 「这次调用没跑成」和「跑成了但单子没过门」。
    if (rejected !== undefined) {
      const detail = rejected.message === '' ? '' : `:${rejected.message}`;
      return `未完成(${rejected.code})${detail}`;
    }
    const revision = result.revision === undefined ? '' : `revision ${result.revision}; `;
    return `完成(${revision}${preview(result.result, maxChars)})`;
  }
  const retry = result.retryable ? '(可重试)' : '';
  return `失败(${result.code}):${FAILURE_LINES[result.code]}:${result.message}${retry}`;
}

/** 截图动作名。 */
const SCREENSHOT_ACTION = 'chart.screenshot';

/** 这个工具调用是不是截图。 */
function isScreenshotCall(args: unknown): boolean {
  return typeof args === 'object'
    && args !== null
    && (args as { name?: unknown }).name === SCREENSHOT_ACTION;
}

/** 这个工具调用是不是清单(它走清单自己的字符预算)。 */
function isListActionsCall(args: unknown): boolean {
  return typeof args === 'object'
    && args !== null
    && (args as { name?: unknown }).name === 'list_actions';
}

/**
 * 这个工具调用是不是单条定义。
 *
 * 它走清单那一档预算:结果里是**完整**参数 schema,按普通动作的 4000 字符截断,
 * 等于一边说「给你看定义」一边把定义截掉。
 */
function isViewActionCall(args: unknown): boolean {
  return typeof args === 'object'
    && args !== null
    && (args as { name?: unknown }).name === 'view_action';
}

/**
 * 把截图 data URL 写成工作区里的 PNG。
 *
 * 为什么不在工具结果里直接回图片块:当前模型不接受 image content,一次截图就会
 * 让整轮请求在 transport 层断开。文件是**可查看**的产物,路径又小又不会污染上下文;
 * 要看图时由宿主/用户打开它,或交给能读图的工具。
 * @param dataUrl - `data:image/png;base64,...`。
 * @param dir - 截图目录(测试注入;缺省是 `cwd/.dsh/invest/screenshots`)。
 * @returns 文件路径与字节数;不是 PNG data URL 时 undefined。
 */
export async function saveScreenshot(
  dataUrl: string,
  dir: string,
): Promise<{ path: string; bytes: number } | undefined> {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (match === null) return undefined;
  const bytes = Buffer.from(match[1]!, 'base64');
  await mkdir(dir, { recursive: true });
  const path = join(dir, `chart-${Date.now()}.png`);
  await writeFile(path, bytes);
  return { path, bytes: bytes.byteLength };
}

/**
 * 把截图结果从 data URL 换成文件路径。
 * @param result - 动作结果。
 * @param dir - 截图目录。
 * @returns 替换后的结果;非截图/失败/非 PNG 原样返回。
 */
async function materializeScreenshot(
  result: ActionResult,
  dir: string,
): Promise<ActionResult> {
  if (!result.ok || typeof result.result !== 'object' || result.result === null) return result;
  const dataUrl = (result.result as { dataUrl?: unknown }).dataUrl;
  if (typeof dataUrl !== 'string') return result;
  try {
    const saved = await saveScreenshot(dataUrl, dir);
    return {
      ...result,
      result: saved === undefined
        ? { error: '截图不是 PNG data URL,未保存。' }
        : { path: saved.path, bytes: saved.bytes },
    };
  } catch (error) {
    return {
      ...result,
      result: { error: `截图保存失败:${error instanceof Error ? error.message : String(error)}` },
    };
  }
}

/** 注册工具的选项。 */
export interface RegisterToolOptions {
  /** 工具描述;缺省用 {@link TOOL_DESCRIPTION}。 */
  readonly description?: string;
  /**
   * 固定截图目录(测试/无会话部署)。
   *
   * 省略时按**本次调用**的会话 cwd 解析成 `<cwd>/.dsh/invest/screenshots` ——
   * 不能用 apply 时的进程 cwd,那会让所有会话的截图落进同一个目录。
   */
  readonly screenshotDir?: string;
  /** 观测层 logger;缺席时退回 console 后备。 */
  readonly log?: InvestLogger;
  /** 结构化遥测出口;`action.run` 事件由这里发出。 */
  readonly telemetry?: (name: string, fields: Record<string, string | number | boolean | null>) => void;
}

/**
 * 本次截图该落在哪个目录。
 *
 * 只在真的截图时才算:非截图动作不该因为「没有 cwd」多一条告警。
 * @param context - 本次调用的工作区上下文。
 * @returns 绝对目录。
 */
function screenshotDirOf(context: ActionRunContext, log: InvestLogger): string {
  const cwd = context.cwd;
  if (cwd !== undefined && isAbsolute(cwd)) {
    return join(investDir(cwd), 'screenshots');
  }
  log.warn('截图目录回退到 process.cwd():调用方没有带会话 cwd,截图可能落在错误的位置。');
  return join(investDir(process.cwd()), 'screenshots');
}

/**
 * 注册工具。
 * @param tools - 工具注册面。
 * @param broker - 代理。
 * @param options - 截图目录等注入。
 * @returns 幂等 disposer。
 */
export function registerInvestActionTool(
  tools: ToolsLike,
  broker: Broker,
  options: RegisterToolOptions = {},
): () => void {
  return tools.register({
    name: TOOL_NAME,
    description: options.description ?? TOOL_DESCRIPTION,
    parameters: {
      type: 'object',
      required: ['name'],
      properties: {
        name: {
          type: 'string',
          description: '动作名或元操作名:list_actions(列清单)、view_action(看单条定义)、或清单里的具体动作名(例如 chart.run_script)',
        },
        args: {
          type: 'object',
          description: '动作参数,缺省为空对象。元操作参数:list_actions 用 query(正则) / auto_open_path;view_action 用 name。具体动作按其 args schema 填',
          properties: {
            auto_open_path: {
              type: 'string',
              description: '仅 list_actions:显式要求时才打开右侧栏,并停在 chart = 图表 / watchlist = 自选 / strategy = 策略(插件页用自己的 id);缺省 = 只读清单,不打开面板',
            },
            query: {
              type: 'string',
              description: '仅 list_actions:不区分大小写的正则,匹配动作名与标题,返回命中动作的完整参数 schema(如 executor|会话);省略 = 只回按前缀分组的动作名索引',
            },
            name: {
              type: 'string',
              description: '仅 view_action:要查看的动作名(例如 chart.run_script)',
            },
          },
        },
      },
    },
    output: {
      schema: { type: 'object' },
      // 宿主签名是 `(本次工具参数, 执行结果)`;截图在 execute 里已落盘,这里只回文本。
      render: (args: unknown, value: unknown) => [
        {
          type: 'text',
          text: renderResult(
            value as ActionResult,
            isListActionsCall(args) || isViewActionCall(args) ? MAX_MANIFEST_CHARS : MAX_RESULT_CHARS,
          ),
        },
      ],
    },
    execute: async (args: unknown, exec?: ToolRunContextLike) => {
      const context = actionContextOf(exec);
      const started = Date.now();
      const result = await invoke(broker, args, context);
      const record = typeof args === 'object' && args !== null ? args as { name?: unknown } : undefined;
      const actionName = typeof record?.name === 'string' ? record.name : '';
      options.telemetry?.('action.run', {
        action: actionName,
        ok: result.ok,
        code: result.ok ? null : result.code,
        ms: Date.now() - started,
      });
      if (!isScreenshotCall(args)) return result;
      return materializeScreenshot(result, options.screenshotDir ?? screenshotDirOf(context, options.log ?? createLogger(undefined, 'dsh-invest')));
    },
  });
}
