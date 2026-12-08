/**
 * 宿主侧的 WebSocket 通道:把一次动作调用送进浏览器,再按 id 把回复对回来。
 *
 * 这一层只做传输与关联,不认动作语义。三条约束决定了它的形状:
 *
 *  1. **失败是返回值**。超时、没有客户端、页面没就绪都折叠成 `failure(...)`,
 *     代理与工具不需要 catch 任何东西。
 *  2. **每个会话只认一个活动页面**(该会话 epoch 最大的那个)。旧页面收到
 *     `superseded` 后不再接收请求;但导航帧仍广播给所有连接 —— 一个尚未 ready 的
 *     页面正是最需要被导航到目标路径的那一个。**不同会话的页面共存**,互不接管:
 *     同一个进程里同时开着 A/B 两个会话时,A 的动作只能落在 A 的页面。
 *  3. **迟到的回复只计数不认领**。超时之后到达的 `res` 与未知 id 无法区分,而把
 *     它当成任何在途请求的回复都会把两个调用搅在一起。
 *
 * ## 会话键与旧客户端
 *
 * 帧里没有 `sessionId` 的旧客户端全部落到一个特殊的「legacy」会话键上,行为与
 * 第一版完全一致(全局单活动页面)。这样升级顺序不受约束:新宿主先上,旧页面照常
 * 工作;旧宿主遇到新页面则忽略它不认识的字段。混用(旧页面 + 带会话的调用)不会
 * 跨会话借用 —— 那是本任务要禁止的事,旧页面必须刷新一次。
 *
 * @module dsh-invest/host/channel/server
 */

import { failure, type ActionResult, type InvestActionInfo, type ViewRequest } from '../../shared/actions.ts';
import type { IndicatorEngineInfo } from '../../shared/indicator/engine.ts';
import {
  parseClientFrame,
  serializeHostFrame,
  type ClientFrame,
  type HostFrame,
} from './frames.ts';

/**
 * 通道眼里的 socket。
 *
 * 刻意不 import `ws`:通道不知道传输实现,测试也就能用一个几十行的替身把它钉住。
 * `on` 的两种事件分开声明,调用方不需要为 message 的参数做联合类型收窄。
 */
export interface ChannelSocket {
  send(data: string): void;
  close(): void;
  on(event: 'message', listener: (data: unknown) => void): void;
  on(event: 'close', listener: () => void): void;
  /**
   * `error` 必须有监听者:Node 的 EventEmitter 在没有任何 error 监听者时会把
   * `'error'` 直接抛出,而 ws 内部在连接层出错时会 emit 它。少这条监听 = 一个
   * 断线能打死整个宿主进程。
   */
  on(event: 'error', listener: (error: unknown) => void): void;
}

/** 通道的构造选项(测试用来压缩等待时间)。 */
export interface ChannelOptions {
  /** 非致命错误的日志出口。 */
  warn?: (message: string) => void;
  /** `request` 缺省超时。 */
  defaultTimeoutMs?: number;
  /** `waitReady` 缺省等待上限。 */
  readyWaitMs?: number;
  /** `waitReady` 的轮询间隔。 */
  readyPollMs?: number;
}

/** 一个页面 self-report 的就绪状态。 */
interface ReadyInfo {
  path: string;
  paths: string[];
  actions: InvestActionInfo[];
  indicatorEngines: IndicatorEngineInfo[];
  epoch: number;
  /** 本页所属会话;旧客户端缺席。 */
  sessionId?: string;
  /** 本页所属会话的工作区;拿不到时缺席。 */
  workspace?: string;
}

/** 一条连接。`ready` 为空表示页面还没挂载完。 */
interface Entry {
  socket: ChannelSocket;
  ready?: ReadyInfo;
  /**
   * 最后一次被接受的 ready 声明的会话(legacy 客户端是空串)。
   *
   * `undefined` = 这条连接还没自报过,它可能属于任何会话;路由只在「不知道」时
   * 把它算作候选,一旦自报就只属于那一个会话。
   */
  sessionId?: string;
  /**
   * 最后一次收到这条连接的任何帧的时刻(`Date.now()`)。
   *
   * 只为一件事存在:**「最近活跃的那一页」**。视图操作(展开侧栏、开 tab)不属于
   * 某个会话,只能挑一个落点;挑人正在用的那一页比挑「第一条」更可能落到对的地方。
   * 没有它时退化为连接顺序,那在第二个窗口打开后就基本靠运气。
   */
  lastSeenAt?: number;
  /** 畸形的 ready 只警告一次:一条坏连接不该把日志刷爆。 */
  warnedMalformedReady?: boolean;
}

/** 一个会话的活动页面与 epoch 高水位。 */
interface SessionState {
  active?: Entry;
  /** 见 {@link Channel.isCurrentEpoch}:按会话保存,一旦接受就不回退。 */
  epochFloor?: number;
}

/** 帧里没有 `sessionId` 的旧客户端共用的键。空串不可能是真实会话 id。 */
const LEGACY_SESSION = '';

/** 一条在途请求。`entry` 用来在连接断开时只结算它自己那一份。 */
interface PendingRequest {
  readonly action: string;
  readonly entry: Entry;
  readonly resolve: (value: ActionResult) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

/** 活动页面自报的会话归属;旧客户端没有这两项。 */
export interface SessionBindingInfo {
  readonly sessionId?: string;
  readonly workspace?: string;
}

/**
 * 通道对代理暴露的面;代理的 `ClientFace` 是它的子集。
 *
 * 每个方法都接受可选的 `sessionId`:给出时只看/只发那一个会话的执行体;省略时
 * 保持第一版的全局行为(legacy 客户端与旧测试)。`undefined` 与空串都表示「没有
 * 会话线索」,内部统一落到 legacy 键,所以不存在「空串是另一个会话」的歧义。
 */
export interface Channel {
  /** 接管一条连接;返回幂等 detach。 */
  attach(socket: ChannelSocket): () => void;
  /** 向指定会话的活动页面(省略 = legacy)下发一次动作并等回复。 */
  request(action: string, args: unknown, timeoutMs?: number, sessionId?: string): Promise<ActionResult>;
  /**
   * 向指定会话的**页面壳**下发一次请求并等回复 —— 不要求页面已 ready。
   *
   * 与 {@link request} 的分工:普通动作需要一个就绪的执行体;壳级请求要处理的
   * 正是「页面还没挂载」——例如请它展开右侧栏、把 tab 打开。落点是该会话的
   * 活动页面,没有活动页面时取一条还没自报会话的连接(宿主在 ready 之前无从知道
   * 它属于哪个会话,而那正是最需要被指挥的那一页);已经自报成别的会话的连接不取。
   */
  shellRequest(action: string, args: unknown, timeoutMs?: number, sessionId?: string): Promise<ActionResult>;
  /**
   * 向**任意一页**的页面壳下发请求,落点取最近活跃的那条连接。
   *
   * 存在的理由:展开侧栏、打开 tab 是**窗口级**资源,不是某个会话的资源。一个
   * 页面此刻画着会话 A,不代表它不能替会话 B 把面板摆出来 —— 只要那页是在屏的
   * 那一页,`sidebarRight.openTab` 本来就落在在屏会话上。而按会话挑选的
   * {@link shellRequest} 在这种情形下会一条都选不中,于是「面板没开」变成一道
   * 谁也过不去的门。
   *
   * 只给视图操作用。动作执行仍然必须走 {@link request}:那条路要求页面确实画着
   * 该会话,借错了页就是把动作跑进别人的界面。
   */
  shellRequestAny(action: string, args: unknown, timeoutMs?: number): Promise<ActionResult>;
  /**
   * 告诉该会话的页面:一个 `display` 类动作已经在宿主侧执行完。
   *
   * 只发给**自报过这个会话**的连接 —— 别的会话的页面画的是别的图,推过去只会让
   * 它白读一次;还没自报的页面挂载时本来就会读最新文档,也就不需要这条通知。
   * 没有页面时静默:这是建议,不是动作成功的前提。
   * @param sessionId - 调用方会话;省略 = 旧客户端的 legacy 连接。
   * @param action - 刚执行完的动作名。
   */
  notifyDisplay(sessionId: string | undefined, action: string): void;
  /**
   * 请该会话的页面自动展示一个视图(例如刚创建的执行会话整页)。
   *
   * 与 {@link notifyDisplay} 的分工:那个是「刷新你已经画着的东西」,这个是
   * 「把用户带到结果所在的那一页」。同样是**建议**:没有页面、页面属于别的会话、
   * 旧客户端不认 `view` 帧,都只是没人展示,不影响动作已经成功。
   *
   * 帧里带 `sessionId`(有的话):还没 ready 的连接也可能收到,页面壳靠它过滤掉
   * 不属于自己的视图请求 —— 一条后台会话的创建不该把别人的窗口翻走。
   * @param sessionId - 调用方会话;省略 = 旧客户端的 legacy 连接。
   * @param view - 要展示的页面 kind 与参数。
   */
  notifyView(sessionId: string | undefined, view: ViewRequest): void;
  /** 当前连着的 socket 数（含 mux 上的车道）。 */
  clients(): number;
  /**
   * 每条活连接自报的会话;`undefined` = 还没自报过,`''` = 旧页面半(ready 不带会话)。
   *
   * 存在的理由是**诊断**:`connected(sessionId) === false` 有两种完全不同的原因
   * —— 一条连接都没有,和「有页面但它们都属于别的会话」。前者该让用户打开面板,
   * 后者该让用户把窗口切到本会话。合并成一句会把人指到错的那件事上。
   *
   * 空串照原样报出而不是折成「没自报」:它不是一个候选会话(内部钉在 legacy 键上,
   * 永远不会被真实会话的请求选中),折成 `undefined` 会让诊断把旧页面说成「还没自报」。
   * @returns 按连接顺序的会话;不泄漏 socket 本身。
   */
  pageSessions(): readonly (string | undefined)[];
  /** 至少有一条连接(不等于页面已就绪)。 */
  connected(sessionId?: string): boolean;
  /** 该会话活动页面自报的可用路径。 */
  paths(sessionId?: string): readonly string[];
  /** 该会话活动页面当前路径;没有就绪页面时 undefined。 */
  readyPath(sessionId?: string): string | undefined;
  /** 该会话活动页面的动作清单。 */
  actions(sessionId?: string): readonly InvestActionInfo[];
  /** 该会话活动页面的指标引擎清单。 */
  indicatorEngines(sessionId?: string): readonly IndicatorEngineInfo[];
  /** 该会话活动页面自报的会话/工作区;旧客户端或没 ready 时 undefined。 */
  binding(sessionId?: string): SessionBindingInfo | undefined;
  /**
   * 这个 epoch 是否仍算「当前」。
   *
   * 判据是**按会话的高水位**(`SessionState.epochFloor`),不是活动页面的 epoch:
   * 活动页卸载/断开后水位仍然保留,否则一个早已被接管的旧页面会在新页面卸载后
   * 重新通过写的 epoch 门。A 会话的新页面只推进 A 的水位,不拦 B 的写。
   * 没有接受过任何 ready 时恒为真(从没 ready 过的旧客户端不该被当成过期请求)。
   */
  isCurrentEpoch(epoch: number, sessionId?: string): boolean;
  /**
   * 请页面导航到某个路径。
   *
   * 给出 `sessionId` 时:该会话已有活动页面就**只发给它**;否则广播,并在帧里带上
   * `sessionId`,让一个尚未 ready 但属于该会话的页面自己认领。
   */
  navigate(path: string, sessionId?: string): void;
  /** 轮询等待该会话的活动页面停在某个路径。 */
  waitReady(path: string, timeoutMs?: number, sessionId?: string): Promise<boolean>;
  /** 超时/未知 id 的迟到回复计数。 */
  lateReplies(): number;
  /** 解析失败的帧计数。 */
  malformedFrames(): number;
  /** 关闭所有连接并结算在途请求。 */
  dispose(): void;
}

/** 看起来像 ready 的原始文本(用于「畸形 ready」的一次性诊断)。 */
const READY_TOPIC = /"topic"\s*:\s*"ready"/;

/** 让定时器不要单独吊住进程;假定时器实现没有 unref,所以要做特征探测。 */
function unref(timer: ReturnType<typeof setTimeout>): void {
  (timer as { unref?: () => void }).unref?.();
}

/** 把 socket 载荷解成文本;ws 在服务端把文本帧也交成 Buffer。 */
const decoder = new TextDecoder();
function decodePayload(data: unknown): string | undefined {
  if (typeof data === 'string') return data;
  if (data instanceof Uint8Array) return decoder.decode(data);
  if (data instanceof ArrayBuffer) return decoder.decode(new Uint8Array(data));
  return undefined;
}

/**
 * 造一个通道。
 * @param options - 超时/轮询/日志出口。
 * @returns 通道。
 */
export function createChannel(options: ChannelOptions = {}): Channel {
  const warn = options.warn;
  const defaultTimeoutMs = options.defaultTimeoutMs ?? 20_000;
  const readyWaitMs = options.readyWaitMs ?? 10_000;
  const readyPollMs = options.readyPollMs ?? 1_000;

  // Map 而不是 Set:attach 要按 socket 去重,二次 attach 必须是 no-op。
  const entries = new Map<ChannelSocket, Entry>();
  const pending = new Map<string, PendingRequest>();
  /** waitReady 的未决 finish;dispose 时统一 resolve(false)。 */
  const waiters = new Set<(value: boolean) => void>();
  /**
   * 每个会话的活动页面与 epoch 高水位。
   *
   * 一页一个会话:旧页面被接管只影响它自己那一格,别的会话完全不受影响 —— 这正是
   * 第一版「一个全局 active」做不到的事。没有 ready 过的会话没有条目(默认空)。
   */
  const sessions = new Map<string, SessionState>();
  let sequence = 0;
  let late = 0;
  let malformed = 0;
  let disposed = false;

  /**
   * 会话键:没有会话线索(旧客户端/旧调用)统一落到 legacy 键。
   * @param sessionId - 调用方或 ready 帧给的会话 id。
   * @returns map 的键。
   */
  function sessionKey(sessionId: string | undefined): string {
    return sessionId === undefined || sessionId === '' ? LEGACY_SESSION : sessionId;
  }

  /**
   * 可能属于这个会话的连接。
   *
   * 已自报该会话的算;**还没自报过的也算** —— 宿主在 ready 之前无从知道那条连接
   * 属于哪个会话,而「页面正打开、ready 还没到」正是要导航的时候。已经自报成
   * 别的会话的连接不算,否则就会跨会话借用执行体。
   * @param key - 会话键。
   * @returns 候选连接。
   */
  function candidateEntries(key: string): Entry[] {
    return [...entries.values()].filter(
      (entry) => entry.sessionId === undefined || entry.sessionId === key,
    );
  }

  /**
   * 清掉某条连接在它自己会话里的活动身份,但保留 epoch 高水位。
   *
   * 只有「它确实是那个会话的 active」时才清:一个被接管/已被替换的旧连接卸载,
   * 不能把新 owner 一起抹掉。
   * @param entry - 要收尾的连接。
   */
  function releaseActive(entry: Entry): void {
    if (entry.sessionId === undefined) return;
    const state = sessions.get(entry.sessionId);
    if (state?.active !== entry) return;
    state.active = undefined;
  }

  /** 发一帧;失败只 warn,不把异常抛回调用方。 */
  function send(entry: Entry, frame: HostFrame): boolean {
    try {
      entry.socket.send(serializeHostFrame(frame));
      return true;
    } catch (error) {
      warn?.(`通道发送失败:${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  /** 结算满足条件的在途请求(默认超时的语义:状态未知)。 */
  function failPending(match: (request: PendingRequest) => boolean, reason: string): void {
    for (const [id, request] of [...pending]) {
      if (!match(request)) continue;
      clearTimeout(request.timer);
      pending.delete(id);
      request.resolve(failure('timeout', `${request.action}:${reason}`));
    }
  }

  /**
   * 摘掉一条连接;**它自己会话**的活动状态与它的在途请求一并收尾。
   *
   * 在途请求按 `timeout` 结算而不是新造一个码:断线时「动作是否已生效」无法得知,
   * 而 timeout 的语义正是状态未知;消息里必须把这句话说出来(见 failure 文案)。
   */
  function detach(entry: Entry): void {
    if (entries.get(entry.socket) !== entry) return;
    entries.delete(entry.socket);
    releaseActive(entry);
    failPending((request) => request.entry === entry, '连接已断开,动作状态未知');
  }

  /** 处理一条回复。 */
  function handleReply(frame: Extract<ClientFrame, { ch: 'res' }>): void {
    const request = pending.get(frame.id);
    if (request === undefined) {
      // 超时之后到达、或根本不是我们发的 id:无法认领,只计数。
      late += 1;
      return;
    }
    clearTimeout(request.timer);
    pending.delete(frame.id);
    if (frame.ok) {
      request.resolve(frame.revision === undefined
        ? { ok: true, result: frame.result }
        : { ok: true, result: frame.result, revision: frame.revision });
      return;
    }
    request.resolve(failure(frame.code, frame.message));
  }

  /**
   * 处理 ready:该会话高水位以下的一律拒绝;高水位及以上由新连接接管**该会话**。
   *
   * **同 epoch 也按接管处理**,即使旧 owner 的 socket 在服务端还挂着。原因:
   * 睡醒/换网/代理杀连接时,客户端先知道自己的 socket 死了并重连,服务端却可能
   * 迟迟收不到 FIN(没有心跳)。若同 epoch 重连被当成“旧页面重新自报”拒掉,
   * 这个活着的页面就会永久只读、永远不再 ready —— 比一个时钟撞车的旧页面更糟。
   * 僵尸页面的防线在客户端:收到 superseded 清 `lastReady`,只读后不再自报。
   *
   * 同一 socket 的重复 ready 原地更新,不给自己发 superseded。不同会话的 ready
   * 落在不同的 `SessionState` 上:谁也不会把谁踢下线。
   */
  function handleReady(entry: Entry, frame: Extract<ClientFrame, { topic: 'ready' }>): void {
    const key = sessionKey(frame.sessionId);
    let state = sessions.get(key);
    if (state?.epochFloor !== undefined && frame.epoch < state.epochFloor) {
      // 被淘汰的旧页面(哪怕换了新 socket)不能借 ready 复活。
      send(entry, { ch: 'evt', topic: 'superseded' });
      return;
    }
    if (state === undefined) {
      state = {};
      sessions.set(key, state);
    }
    if (state.active !== undefined && state.active !== entry) {
      send(state.active, { ch: 'evt', topic: 'superseded' });
      state.active.ready = undefined;
    }
    entry.ready = {
      path: frame.path,
      paths: [...frame.paths],
      actions: [...frame.actions],
      indicatorEngines: [...frame.indicatorEngines],
      epoch: frame.epoch,
      ...(frame.sessionId === undefined ? {} : { sessionId: frame.sessionId }),
      ...(frame.workspace === undefined ? {} : { workspace: frame.workspace }),
    };
    /*
     * 同一页换会话(同一页只有一个壳,后绑定的会话胜出):先把旧会话里的活动身份
     * 摘掉,否则旧的 active 还指着它,那个会话的请求就会被送进一个已经改属别的
     * 会话的页面 —— 正是本任务要禁止的跨会话借用。
     */
    if (entry.sessionId !== undefined && entry.sessionId !== key) releaseActive(entry);
    // 自报之后,这条连接就只属于这个会话;legacy 页面也被钉在 legacy 键上。
    entry.sessionId = key;
    state.active = entry;
    // 只有被接受的 ready 才推进该会话的高水位。
    state.epochFloor = frame.epoch;
  }

  /**
   * 处理 `not-ready`:页面卸载了,但 socket 还活着。
   *
   * 只清这条连接的 ready 与**它自己会话**的活动身份,不摘连接 —— 刷新/切走之后
   * 同一个页面会重新 ready。清 `active` 是必须的:否则 `readyPath()` 会继续指着
   * 一个已经不在的页面,宿主会对着它下发请求(navigate 也失去意义)。高水位不清。
   */
  function handleNotReady(entry: Entry): void {
    entry.ready = undefined;
    // 页面已经卸载,它名下在途的请求不可能再有回包 —— 按「状态未知」立刻结算,
    // 而不是让调用方等满超时。
    failPending((request) => request.entry === entry, '页面已卸载,动作状态未知');
    // epochFloor 刻意不清:旧页面不能因为新页面卸载而重新变成“当前”。
    releaseActive(entry);
  }

  /** 处理一条入站帧。 */
  function handleMessage(entry: Entry, data: unknown): void {
    // 任何入站帧都算「这一页还在被用」:视图落点靠它挑。
    entry.lastSeenAt = Date.now();
    const text = decodePayload(data);
    if (text === undefined) {
      malformed += 1;
      return;
    }
    const frame = parseClientFrame(text);
    if (frame === undefined) {
      malformed += 1;
      if (entry.warnedMalformedReady !== true && READY_TOPIC.test(text)) {
        entry.warnedMalformedReady = true;
        warn?.('收到畸形的 ready 帧,已忽略;这条连接的同类警告不再重复');
      }
      return;
    }
    if (frame.ch === 'res') {
      handleReply(frame);
      return;
    }
    if (frame.topic === 'not-ready') {
      handleNotReady(entry);
      return;
    }
    handleReady(entry, frame);
  }

  /** 向所有连接广播;不经过 `this`,方法被解构后仍然工作。 */
  function broadcastFrame(frame: HostFrame): void {
    for (const entry of entries.values()) send(entry, frame);
  }

  /**
   * 向一条连接下发请求并等它回包。
   *
   * `request` 与 `shellRequest` 只差「挑哪条连接」;发帧、计时、关联回包都在这里,
   * 免得两处各写一份超时与发送失败的收尾。
   * @param entry - 目标连接。
   * @param action - 动作名或壳级请求名。
   * @param args - 请求参数。
   * @param timeout - 超时上限(毫秒)。
   * @returns 客户端的结果。
   */
  function requestEntry(
    entry: Entry,
    action: string,
    args: unknown,
    timeout: number,
  ): Promise<ActionResult> {
    const id = `req-${++sequence}`;
    return new Promise<ActionResult>((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve(failure('timeout', `${action}:超时(${timeout}ms),动作状态未知`));
      }, timeout);
      unref(timer);
      pending.set(id, { action, entry, resolve, timer });
      if (!send(entry, { ch: 'req', id, action, args, deadlineMs: timeout })) {
        // 连发送都失败,就一定不会有回包;立刻按「状态未知」收尾,而不是等满超时。
        clearTimeout(timer);
        pending.delete(id);
        resolve(failure('timeout', `${action}:发送失败,动作状态未知`));
      }
    });
  }

  return {
    attach(socket) {
      // dispose 是终态;同一 socket 的二次 attach 也只该有一条连接与一份监听。
      if (disposed || entries.has(socket)) return () => {};
      const entry: Entry = { socket };
      entries.set(socket, entry);
      socket.on('message', (data) => handleMessage(entry, data));
      socket.on('close', () => detach(entry));
      return () => detach(entry);
    },

    async request(action, args, timeoutMs, sessionId) {
      const key = sessionKey(sessionId);
      if (entries.size === 0) {
        return failure('client-unavailable', `${action}:没有客户端连接(先打开 dsh-invest 面板)`);
      }
      const entry = sessions.get(key)?.active;
      if (entry === undefined) {
        /*
         * 「这个会话没有页面」与「页面开着但还没 ready」是两种答案。
         *
         * 只有还没自报过的连接可能是这个会话的页面(宿主在 ready 前无从知道);
         * 如果所有连着的页面都已自报成别的会话,那这个会话确实没有执行体 ——
         * 说 ui-not-ready 会让 agent 对着一个永远好不了的状态重试。
         */
        if (candidateEntries(key).length === 0) {
          return failure(
            'client-unavailable',
            `${action}:会话 ${sessionId ?? '(legacy)'} 没有客户端页面连接`,
          );
        }
        return failure('ui-not-ready', `${action}:页面还没就绪`);
      }
      return requestEntry(entry, action, args, timeoutMs ?? defaultTimeoutMs);
    },

    async shellRequest(action, args, timeoutMs, sessionId) {
      const key = sessionKey(sessionId);
      if (entries.size === 0) {
        return failure('client-unavailable', `${action}:没有客户端连接(先打开 dsh-invest 面板)`);
      }
      /*
       * 落点:该会话的活动页面优先;没有就取第一条**还没自报会话**的连接 ——
       * 页面壳在 apply 时就连上了,所以它能在页面组件挂载之前把面板摆好。
       * 已经自报成别的会话的连接不取,否则会把 tab 开进别人的页面。
       */
      const entry = sessions.get(key)?.active ?? candidateEntries(key)[0];
      if (entry === undefined) {
        return failure(
          'client-unavailable',
          `${action}:会话 ${sessionId ?? '(legacy)'} 没有客户端页面连接`,
        );
      }
      return requestEntry(entry, action, args, timeoutMs ?? defaultTimeoutMs);
    },

    async shellRequestAny(action, args, timeoutMs) {
      if (entries.size === 0) {
        return failure('client-unavailable', `${action}:没有客户端连接(先打开 dsh-invest 面板)`);
      }
      /*
       * 落点:最近活跃的那一页。「最近」用任何入站帧刷新,因为人正在用的那一页
       * 会有心跳与 ready,而闲置的窗口不会 —— 这比「按连接顺序取第一条」稳,
       * 后者在多窗口下基本靠运气。
       */
      let entry: Entry | undefined;
      for (const candidate of entries.values()) {
        if (entry === undefined || (candidate.lastSeenAt ?? 0) >= (entry.lastSeenAt ?? 0)) {
          entry = candidate;
        }
      }
      if (entry === undefined) {
        return failure('client-unavailable', `${action}:没有客户端连接(先打开 dsh-invest 面板)`);
      }
      return requestEntry(entry, action, args, timeoutMs ?? defaultTimeoutMs);
    },

    notifyDisplay(sessionId, action) {
      const key = sessionKey(sessionId);
      const frame: HostFrame = { ch: 'evt', topic: 'display', action };
      /*
       * 用 `candidateEntries` 而不是严格的 key 相等：**还没自报 ready 的连接也要算**。
       *
       * 这是 2026-11-01 实测出来的：agent 已经 `session.start` 成功，页面却是旧状态，
       * 只有手动刷新才变。原因就是那条连接 `connected: true` 但 `paths: []` ——
       * 页面开着、ready 还没到，`entry.sessionId` 仍是 undefined，严格相等直接把它
       * 跳过，通知打在空处。而同一个函数族的 `navigate` 早就用了宽松匹配，两者的
       * 「能到哪」不该不一样。
       *
       * 失败开放是对的：多发给一个还没自报的连接，代价是它按自己的绑定过滤、也许
       * 白读一次；少发则用户盯着一个说谎的界面。
       */
      for (const entry of candidateEntries(key)) send(entry, frame);
    },

    notifyView(sessionId, view) {
      const key = sessionKey(sessionId);
      const frame: HostFrame = {
        ch: 'evt',
        topic: 'view',
        kind: view.kind,
        ...(view.params === undefined ? {} : { params: view.params }),
        ...(view.title === undefined ? {} : { title: view.title }),
        ...(sessionId === undefined ? {} : { sessionId }),
      };
      /*
       * 候选连接与 display 同一条判据:还没自报的连接也发。`ui.ensure` 可能刚把
       * 面板打开、ready 还没到,而那正是「刚创建完、用户等着看」的那一秒;漏掉它
       * 就等于自动打开永远不会发生在最需要的时刻。页面壳按帧里的会话绑定过滤。
       */
      for (const entry of candidateEntries(key)) send(entry, frame);
    },

    clients() {
      return entries.size;
    },


    pageSessions() {
      return [...entries.values()].map((entry) => entry.sessionId);
    },

    connected(sessionId) {
      if (sessionId === undefined) return entries.size > 0;
      return candidateEntries(sessionKey(sessionId)).length > 0;
    },

    paths(sessionId) {
      const ready = sessions.get(sessionKey(sessionId))?.active?.ready;
      return ready === undefined ? [] : [...ready.paths];
    },

    readyPath(sessionId) {
      return sessions.get(sessionKey(sessionId))?.active?.ready?.path;
    },

    actions(sessionId) {
      const ready = sessions.get(sessionKey(sessionId))?.active?.ready;
      return ready === undefined ? [] : [...ready.actions];
    },

    indicatorEngines(sessionId) {
      const ready = sessions.get(sessionKey(sessionId))?.active?.ready;
      return ready === undefined ? [] : [...ready.indicatorEngines];
    },

    binding(sessionId) {
      const ready = sessions.get(sessionKey(sessionId))?.active?.ready;
      if (ready === undefined) return undefined;
      if (ready.sessionId === undefined && ready.workspace === undefined) return undefined;
      return {
        ...(ready.sessionId === undefined ? {} : { sessionId: ready.sessionId }),
        ...(ready.workspace === undefined ? {} : { workspace: ready.workspace }),
      };
    },

    isCurrentEpoch(epoch, sessionId) {
      const floor = sessions.get(sessionKey(sessionId))?.epochFloor;
      return floor === undefined || epoch >= floor;
    },

    navigate(path, sessionId) {
      if (sessionId === undefined) {
        // 旧调用:保持第一版的广播语义(帧里不带 sessionId,旧页面照常认领)。
        broadcastFrame({ ch: 'evt', topic: 'navigate', path });
        return;
      }
      const active = sessions.get(sessionKey(sessionId))?.active;
      if (active !== undefined) {
        // 该会话已有活动页面:只发它,别的会话一个字节都不该看见。
        send(active, { ch: 'evt', topic: 'navigate', path, sessionId });
        return;
      }
      // 还没有活跃页面:广播,但把 sessionId 带上,由页面按自己的绑定过滤。
      broadcastFrame({ ch: 'evt', topic: 'navigate', path, sessionId });
    },

    waitReady(path, timeoutMs, sessionId) {
      const key = sessionKey(sessionId);
      const isThere = (): boolean => sessions.get(key)?.active?.ready?.path === path;
      if (isThere()) return Promise.resolve(true);
      const limit = timeoutMs ?? readyWaitMs;
      return new Promise<boolean>((resolve) => {
        let poll: ReturnType<typeof setTimeout> | undefined;
        let deadline: ReturnType<typeof setTimeout> | undefined;
        const finish = (value: boolean): void => {
          waiters.delete(finish);
          clearTimeout(deadline);
          if (poll !== undefined) clearTimeout(poll);
          resolve(value);
        };
        waiters.add(finish);
        deadline = setTimeout(() => finish(false), limit);
        unref(deadline);
        const tick = (): void => {
          if (isThere()) {
            finish(true);
            return;
          }
          poll = setTimeout(tick, readyPollMs);
          unref(poll);
        };
        poll = setTimeout(tick, readyPollMs);
        unref(poll);
      });
    },

    lateReplies() {
      return late;
    },

    malformedFrames() {
      return malformed;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of [...entries.values()]) {
        entries.delete(entry.socket);
        try {
          entry.socket.close();
        } catch {
          /* 连接已经不在了:清理路径不该因为一条死连接中断。 */
        }
      }
      sessions.clear();
      for (const finish of [...waiters]) finish(false);
      failPending(() => true, '通道已释放,动作状态未知');
      entries.clear();
    },
  };
}

/** 升级请求的最小切面(remoteAddress 用于 loopback 门,headers 用于同源门)。 */
export interface UpgradeRequestLike {
  socket?: { remoteAddress?: string };
  /** Node 已把 header 名字小写;这里按小写键读取。 */
  headers?: Record<string, string | string[] | undefined>;
}

/** 升级 socket 的最小切面(拒绝时唯一要做的动作)。 */
export interface UpgradeSocketLike {
  destroy(): void;
}

/** WebSocketServer 在 `noServer` 模式下被用到的方法(只有 error 监听是可选的)。 */
export interface UpgradeServerLike {
  handleUpgrade(req: unknown, socket: unknown, head: unknown, onSocket: (socket: ChannelSocket) => void): void;
  close(): void;
  on?(event: 'error', listener: (error: unknown) => void): void;
}

/** 取 header 的第一个值;Node 的 `set-cookie` 之类才可能是数组。 */
function firstHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** host 比较前统一大小写与尾斜杠。 */
function normalizeHost(value: string): string {
  return value.replace(/\/+$/, '').toLowerCase();
}

/**
 * Origin 门。
 *
 * 浏览器会给 WebSocket 带上 `Origin`,而 loopback 门只证明「请求来自本机」——
 * 一个任意网页都能从本机发起连接。所以有 Origin 时必须证明它与 Host 同源,
 * 否则升级请求会把执行体交给一个 drive-by 页面。
 *
 * Origin 缺席时放行:非浏览器客户端(curl/脚本/测试)不会带它,而它们已经过了
 * loopback 门。`Origin: null` 明确拒绝。
 * @param req - 升级请求。
 * @returns 是否可以继续握手。
 */
function sameOrigin(req: UpgradeRequestLike): boolean {
  const origin = firstHeader(req.headers?.origin);
  if (origin === undefined) return true;
  const host = firstHeader(req.headers?.host);
  if (host === undefined || origin === 'null') return false;
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }
  return normalizeHost(originHost) === normalizeHost(host);
}

/**
 * 造 upgrade 处理器:先过 loopback 门与同源门,再把握手交给 WebSocketServer。
 *
 * 两道门都在 `handleUpgrade` **之前**:WebSocket 握手一旦被接管,响应就不再经过
 * HTTP 那一层的接口检查,所以判断必须是升级路径上自己的第一件事。
 * @param options - 通道、升级服务器、loopback 判定与 warn 出口。
 * @returns upgrade 处理器。
 */
export function createUpgradeHandler(options: {
  readonly channel: Pick<Channel, 'attach'>;
  readonly server: UpgradeServerLike;
  readonly isLoopback: (req: UpgradeRequestLike) => boolean;
  readonly warn?: (message: string) => void;
}): (req: UpgradeRequestLike, socket: UpgradeSocketLike, head: unknown) => void {
  // WebSocketServer 自身也会 emit 'error';没有监听者时同样会变成进程级异常。
  options.server.on?.('error', (error) => {
    options.warn?.(`WebSocketServer 出错:${error instanceof Error ? error.message : String(error)}`);
  });
  return (req, socket, head) => {
    if (!options.isLoopback(req)) {
      socket.destroy();
      return;
    }
    if (!sameOrigin(req)) {
      socket.destroy();
      return;
    }
    options.server.handleUpgrade(req, socket, head, (client) => {
      // 必须在 attach 之前:ws 的 'error' 没有监听者时,Node 会把事件变成进程级异常。
      client.on('error', (error) => {
        options.warn?.(`WebSocket 连接出错:${error instanceof Error ? error.message : String(error)}`);
      });
      options.channel.attach(client);
    });
  };
}
