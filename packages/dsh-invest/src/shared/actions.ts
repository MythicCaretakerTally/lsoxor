/**
 * 动作契约(双半共享,纯类型 + 两个纯函数)。
 *
 * 面向 agent 的接口只有 `invest_action(name, args)`,所以这里定义的是**唯一**
 * 会被两侧同时实现的东西:一个动作声明它在哪里执行(`side`)、参数长什么样、
 * 是否可重试、失败用什么码。任何一侧的实现都不得扩展这个形状 —— 一旦扩展,
 * 另一侧就必须认识它,「加能力只加动作」这条就不成立了。
 *
 * @module dsh-invest/shared/actions
 */

import { ACTION_DOCS } from './actions/docs.ts';

/** 动作在哪一侧执行。路由只看这一个字段。 */
export type ActionSide = 'client' | 'host';

/**
 * 动作对**前端**的依赖类别 —— 也就是「没有画着本会话的页面时,它还能不能执行」。
 *
 * 分成三类而不是二类,是因为「在页面里执行」与「需要页面渲染」不是一回事:
 * 图表文档动作写的是工作区里的 `chart.json`,页面只是它的展示面。把它们归成
 * `client` 的后果,是**后台会话**调一次 `chart.set_symbol` 就要把用户的窗口从前台
 * 会话切走 —— 而状态本来就能落盘,等用户打开页面再看也完全一样。
 *
 * 所以判据只有一条:**结果的权威形态是不是像素**。是 → `render`;不是 → 后台能做,
 * 只是「做完看不看得见」的区别。
 */
export type ActionClass =
  /**
   * 必须由画着本会话的页面执行:结果只存在于渲染里(截图),后台无法复现。
   *
   * 这一类是唯一会因「会话在后台/面板在别的会话」而失败的;失败码如实说清,
   * 不要重试到弹窗风暴。
   */
  | 'render'
  /**
   * 后台就能执行,前端只是它的展示面:状态已经落盘,用户打开页面就能看到。
   *
   * 前端展示是**建议**而不是条件 —— 没有页面、页面在后台、面板属于别的会话,
   * 都不影响执行;执行完也不需要任何前台动作。
   */
  | 'display'
  /** 仅后台执行:根本没有前端展示面(账户、策略、Executor Session、下单、设置)。 */
  | 'headless';

/**
 * 失败码。封闭集合:两侧的实现都必须落在这几个里。
 *
 * 刻意区分「没有客户端」(`client-unavailable`)与「客户端在、但页面没就绪」
 * (`ui-not-ready`):前者重试一万次也一样,后者隔一秒就可能好了。合成一个码的
 * 后果是 agent 对着一个永远好不了的错误反复重试。
 */
export type ActionErrorCode =
  | 'bad-args'
  | 'action-unknown'
  | 'client-unavailable'
  | 'ui-not-ready'
  | 'unknown-path'
  | 'timeout'
  | 'engine-missing'
  /*
   * 行情取不到(上游限速/临时故障)。与 `not-implemented` 分开:后者是「这个部署
   * 没有这个能力」,再试也一样;而这里过一会儿就可能有。
   */
  | 'data-unavailable'
  | 'script-error'
  /*
   * 策略被另一个会话挂着。它**不是** `script-error`:后者告诉 agent「运行时炸了,
   * 照消息修参数」,而这里要做的是回去问人「要不要接管」。混成 script-error 的
   * 后果是 agent 新建一条同名策略绕开,用户原来的 Executor Session 与成交历史就断在那里了。
   */
  | 'strategy-in-use'
  | 'stale-revision'
  | 'superseded'
  /*
   * 面板归**另一个会话的前台**所有,所以这一次没开、也不该等页面就绪。
   * 它**不是** `ui-not-ready`:后者告诉 agent「等它准备好再试」,而这里的答案是
   * 「等人」—— 人没批准就不会有任何东西变好。写成可重试只会让 agent 连环重试,
   * 把人机批准刷成弹窗风暴。
   */
  | 'blocked-session'
  | 'not-implemented'
  /** 湖被另一个实例持有写锁；读可以，写不行。 */
  | 'read-only';

/** 参数 schema。刻意不引入 JSON Schema 依赖:第一版只需要形状,由消费方解释。 */
export type ActionArgsSchema = Record<string, unknown>;

/**
 * 页面壳的**保留请求名**(不是动作,不进 `list_actions`)。
 *
 * 它走同一条 `req`/`res` 通道,但处理者是页面级外壳而不是动作注册表 —— 于是
 * **页面还没 ready 时也能执行**。「把面板摆出来」正是 ready 之前唯一有意义的事。
 * 子插件不应注册同名动作:外壳会先截住它。
 */
export const ENSURE_UI_ACTION = 'ui.ensure';

/**
 * 一次动作调用的运行上下文。
 *
 * `cwd` 是**调用方会话**的工作区(工具来自 `exec.agent.session.header.cwd`),
 * 不是进程 cwd。宿主动作靠它把文件写到正确的工作区。
 *
 * `sessionId` 是**调用方会话本身**(工具来自 `exec.agent.session.id`)。客户端动作
 * 靠它选执行体:同一个进程里可能同时开着多个会话的页面,请求只能交给同一个会话
 * 的那一页;缺省表示调用方没有会话线索,退回旧版的「全局单活动页面」行为。
 */
export interface ActionRunContext {
  /** 绝对路径;缺省表示调用方没有会话信息,由动作自己决定回退。 */
  readonly cwd?: string;
  /** 调用方会话 id;缺省表示没有会话线索(旧客户端/非会话调用)。 */
  readonly sessionId?: string;
  /**
   * 调用方工具回合的取消信号。只给宿主动作用:审批要能在用户停止回合时撤回,
   * 否则问题面板会挂到一个已经结束的回合上。不随客户端动作下发。
   */
  readonly signal?: AbortSignal;
}

/** 动作的元数据面 —— 也就是 `list_actions` 返回的那一份。 */
export interface InvestActionInfo {
  /** 全局唯一,建议 `域.动词`(例:`chart.run_script`)。 */
  readonly name: string;
  /** 在哪一侧执行。 */
  readonly side: ActionSide;
  /**
   * 对前端的依赖类别。声明时可省:客户端动作缺省 `render`、宿主动作缺省
   * `headless`(见 {@link actionClassOf});「后台可执行、只是推荐在前端看」的那几条
   * 必须显式写 `display`。
   */
  readonly class?: ActionClass;
  /** 一句话说明,进 `list_actions` 与工具描述。 */
  readonly title: string;
  /** 参数 schema,agent 靠它自检,宿主靠它预校验。 */
  readonly args: ActionArgsSchema;
  /**
   * 目的地路径。**只对 `render` 动作有意义**:那类动作需要这个页面在场,代理据此
   * 导航并等 ready。
   */
  readonly autoOpen?: string;
  /**
   * 结果在哪个页面能看见。**只对 `display` 动作有意义**,而且纯属建议:清单里用它
   * 告诉 agent「做完之后用户可以去看哪里」,执行本身不等、不导航、不要求前台。
   */
  readonly displayAt?: string;
  /** `pure` 可任意重试;`mutable` 成功后推进 revision,撞车即 `stale-revision`。 */
  readonly idempotency: 'pure' | 'mutable';
  /** 超过这个时间就是 unknown,不是失败。 */
  readonly timeoutMs?: number;
  /** 成功时返回值的形状;进 `list_actions` / `view_action`,agent 不用跑一次才知道。 */
  readonly returns?: ActionArgsSchema;
  /** 一条可直接套用的参数示例。 */
  readonly examples?: readonly unknown[];
  /** 这个动作会返回的失败码。 */
  readonly errors?: readonly ActionErrorCode[];
  /** 联动：这一步前后通常接哪些动作。 */
  readonly links?: readonly string[];
}

/**
 * 一个「请前端展示这个视图」的请求。
 *
 * 它是**建议**,不是动作的前置条件:没有页面、页面绑定的是别的会话、旧客户端不认
 * 这条帧,都只是没人展示,动作本身照常成功。所以 `kind`/`params` 用客户端页面栈的
 * 词汇,宿主不解释它们 —— 宿主只负责把动作结果里「该看哪一页」翻译成这个形状。
 *
 * 与 `autoOpen` 的区别:那个是 `render` 动作**执行前**必须把页面导航到位;这个是
 * 动作**成功后**把结果摆到用户眼前,不参与执行、不等待、不报错。
 */
export interface ViewRequest {
  /** 页面 kind(与 `ctx.invest.pages` 注册的 kind 同值,如 `executor-session`)。 */
  readonly kind: string;
  /** 页面参数,由注册该 kind 的客户端解释。 */
  readonly params?: Readonly<Record<string, unknown>>;
  /** 页面栈标题;省略时由页面注册自己算。 */
  readonly title?: string;
}

/** 动作 = 元数据 + 执行体。 */
export interface InvestAction extends InvestActionInfo {
  /**
   * 真正执行。失败**抛**错(由代理翻译成码),成功直接返回结果。
   * @param args - 已预校验的参数。
   * @param context - 本次调用的工作区上下文(见 {@link ActionRunContext})。
   */
  run(args: unknown, context?: ActionRunContext): Promise<unknown>;
  /**
   * 成功之后建议前端自动展示的视图(可选)。
   *
   * 只在动作**成功**后调用一次;返回值是 `undefined` 就什么也不做。抛错只记一条
   * 告警,绝不把一次成功的动作改写成失败 —— 展示是建议,见 {@link ViewRequest}。
   * @param result - 动作的成功结果(`ActionResult.result`)。
   * @param context - 本次调用的上下文。
   * @returns 要展示的视图;没有就是 undefined。
   */
  reveal?(result: unknown, context?: ActionRunContext): ViewRequest | undefined;
}

/** 一次动作调用的结果。失败是返回值,不是异常。 */
export type ActionResult =
  | { readonly ok: true; readonly result: unknown; readonly revision?: number }
  | {
      readonly ok: false;
      readonly code: ActionErrorCode;
      readonly message: string;
      readonly retryable: boolean;
    };

/**
 * 造一个带失败码的错误。
 *
 * 两侧的执行体都允许**抛**而不是返回结果:一条动作里有好几个可能失败的步骤,
 * 在每个调用点判一次返回值一定会漏掉一处,而漏掉的那一处会以一个「成功」的
 * undefined 回到 agent 手里。翻译成 {@link ActionResult} 只在代理里做一次。
 * @param code - 封闭集合里的失败码。
 * @param message - 给人看的一句话。
 * @param revision - `stale-revision` 时带上撞见的当前 revision。
 * @returns 带 `code` 的错误。
 */
export function codedError(
  code: ActionErrorCode,
  message: string,
  revision?: number,
): Error & { code: ActionErrorCode; revision?: number } {
  const error = new Error(message) as Error & { code: ActionErrorCode; revision?: number };
  error.code = code;
  if (revision !== undefined) error.revision = revision;
  return error;
}

/**
 * 哪些码值得重试。
 *
 * 由码推导而不是由调用方填:让每个调用点自己判断,结果是同一个码在两处有不同答案,
 * 而 agent 只能看到它碰巧遇到的那个。
 */
const RETRYABLE: Readonly<Record<ActionErrorCode, boolean>> = {
  'bad-args': false,
  'action-unknown': false,
  'client-unavailable': false,
  'ui-not-ready': true,
  'unknown-path': false,
  timeout: false,
  'engine-missing': false,
  'data-unavailable': true,
  'script-error': false,
  'strategy-in-use': false,
  'stale-revision': false,
  superseded: false,
  'blocked-session': false,
  'not-implemented': false,
  'read-only': false,
};

/**
 * 造一个失败结果。
 * @param code - 失败码。
 * @param message - 给人看的一句话;调用方不解析它。
 * @returns 带 `retryable` 的失败结果。
 */
export function failure(code: ActionErrorCode, message: string): ActionResult {
  return { ok: false, code, message, retryable: RETRYABLE[code] };
}

/**
 * 这个码是否可重试。
 * @param code - 失败码。
 * @returns 是否可重试。
 */
export function isRetryable(code: ActionErrorCode): boolean {
  return RETRYABLE[code];
}

/**
 * 收窄成失败码。
 *
 * 只认自己的键(`Object.hasOwn`):`toString` / `constructor` 这些原型链上的名字
 * 会让 `value in RETRYABLE` 得到真,于是「一个随便的字符串」被当成合法失败码。
 * @param value - 待收窄的值。
 * @returns 是不是封闭集合里的码。
 */
export function isActionErrorCode(value: unknown): value is ActionErrorCode {
  return typeof value === 'string' && Object.hasOwn(RETRYABLE, value);
}

/**
 * 一个动作对前端的要求。没显式声明时按执行侧推:客户端动作必然需要页面
 * (`render`),宿主动作**默认**不需要(`headless`)。
 *
 * 显式写 `display` 是本字段唯一能表达「后台能执行、但推荐在前端看」的方式 ——
 * 靠 `side` 推不出来,所以那几条动作必须自己说。
 * @param info - 动作的 `side` 与可选的 `class`(客户端自报的清单也走这里)。
 * @returns 三类之一。
 */
export function actionClassOf(
  info: Pick<InvestActionInfo, 'side' | 'class'>,
): ActionClass {
  return info.class ?? (info.side === 'client' ? 'render' : 'headless');
}

/**
 * 从动作里剥出可序列化的元数据。
 * @param action - 动作。
 * @returns 元数据(不含 `run`;`class` 一定已物化,agent 不必再推)。
 */
export function actionInfo(action: InvestAction): InvestActionInfo {
  const doc = ACTION_DOCS[action.name];
  const info: InvestActionInfo = {
    name: action.name,
    side: action.side,
    class: actionClassOf(action),
    title: action.title,
    args: action.args,
    idempotency: action.idempotency,
    ...(action.autoOpen === undefined ? {} : { autoOpen: action.autoOpen }),
    ...(action.displayAt === undefined ? {} : { displayAt: action.displayAt }),
    ...(action.timeoutMs === undefined ? {} : { timeoutMs: action.timeoutMs }),
    ...(action.returns === undefined ? {} : { returns: action.returns }),
    ...(action.examples === undefined ? {} : { examples: action.examples }),
    ...(action.errors === undefined ? {} : { errors: action.errors }),
    ...(action.links === undefined ? {} : { links: action.links }),
    ...(doc === undefined ? {} : {
      ...(action.returns !== undefined || doc.returns === undefined ? {} : { returns: doc.returns }),
      ...(action.examples !== undefined || doc.examples === undefined ? {} : { examples: doc.examples }),
      ...(action.errors !== undefined || doc.errors === undefined ? {} : { errors: doc.errors as readonly ActionErrorCode[] }),
      ...(action.links !== undefined || doc.links === undefined ? {} : { links: doc.links }),
    }),
  };
  return info;
}

/**
 * CLI ↔ 宿主的能力面契约版本。**主版本**不同就不许连 —— 让一个只认识旧字段的
 * 客户端去调新宿主,失败会伪装成业务错误,而实际原因是契约。
 */
export const INVEST_API_VERSION = 1;
