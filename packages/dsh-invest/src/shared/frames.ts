// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * WebSocket 帧的契约与解析(双半共享)。
 *
 * 两份实现(宿主解析客户端帧、浏览器解析宿主帧)必须对**同一个**形状达成一致,
 * 所以类型与解析都放在这里,而不是各写一份。解析一律**不信任**输入:畸形帧返回
 * undefined,由调用方计数并丢弃 —— 把异常抛回 socket 循环会连带踢掉同一条连接上
 * 的其它在途调用。
 *
 * 为什么形状校验不深到动作对象内部:清单是同一份代码在浏览器里生成后原样回传的,
 * 宿主只需要保证「顶层字段类型对」就能安全地把它交给代理;把每个动作字段再验一遍
 * 只会把这层变成第二套契约。
 *
 * @module dsh-invest/shared/frames
 */

import type { ActionErrorCode, InvestActionInfo } from './actions.ts';
import { isActionErrorCode } from './actions.ts';
import type { IndicatorEngineInfo } from './indicator/engine.ts';

/**
 * 宿主发给客户端的帧。与设计 §18.5 逐字一致。
 *
 * `navigate` 可以带 `sessionId`:它让**还没 ready** 的页面也能判断这条导航是不是
 * 给它的(宿主此时还不知道那条连接属于哪个会话,只能广播)。
 *
 * `display` 是「后台已经做完、前端顺手刷新一下」的通知:`action` 是刚跑完的
 * `display` 类动作名(见 `shared/actions.ts` 的 `ActionClass`)。它**不带文档** ——
 * 页面自己重读自己那张图,既不会认错图,也不会被一份过时的快照带偏。
 *
 * `view` 是「动作成功之后把结果摆到用户眼前」的建议(见 `ViewRequest`):`kind` 是
 * 客户端页面栈的页面 kind,`params` 由那一页自己解释。它同样不带会话以外的状态,
 * 而且只是建议 —— 页面不在、绑定的是别的会话、旧客户端不认,都静默丢弃。
 * `sessionId` 让还没 ready 的页面也能判断这条帧是不是给自己的;给了就必须按绑定过滤。
 */
export type HostFrame =
  | { ch: 'req'; id: string; action: string; args: unknown; deadlineMs?: number }
  | { ch: 'evt'; topic: 'superseded' }
  | { ch: 'evt'; topic: 'navigate'; path: string; sessionId?: string }
  | { ch: 'evt'; topic: 'display'; action: string }
  | {
      ch: 'evt';
      topic: 'view';
      kind: string;
      params?: Readonly<Record<string, unknown>>;
      title?: string;
      sessionId?: string;
    };

/**
 * 客户端发给宿主的帧。
 *
 * `ready` 里的 `sessionId`/`workspace` 是**新字段**:宿主据此把这条连接绑定到会话,
 * 并在路由时只把它当作那个会话的执行体。旧客户端不发它们,宿主退回全局单活动页面
 * 的行为(见 `host/channel/server.ts` 的 LEGACY_SESSION)。
 */
export type ClientFrame =
  | { ch: 'res'; id: string; ok: true; result: unknown; revision?: number }
  | { ch: 'res'; id: string; ok: false; code: ActionErrorCode; message: string }
  | {
      ch: 'evt';
      topic: 'ready';
      path: string;
      paths: string[];
      actions: InvestActionInfo[];
      indicatorEngines: IndicatorEngineInfo[];
      epoch: number;
      /** 本页所属的会话;旧客户端缺席。 */
      sessionId?: string;
      /** 本页所属会话的工作区(`session.header.cwd`);拿不到时缺席。 */
      workspace?: string;
    }
  | { ch: 'evt'; topic: 'not-ready' };

/** 普通对象(不含 null / 数组)。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 可选字符串字段:缺席 → undefined,在但不是非空字符串 → null。
 *
 * 用 null 而不是抛错/返回空串:「缺席」是合法旧客户端,「给了个坏值」是畸形帧,
 * 两者必须分开处理 —— 把坏值当缺席会让空串会话 id 悄悄退回全局路由。
 * @param value - 原始字段。
 * @returns 字段值、undefined(缺席)或 null(非法)。
 */
function optionalText(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  return typeof value === 'string' && value !== '' ? value : null;
}

/** 解析 `res`;形状不对返回 undefined。 */
function parseReply(value: Record<string, unknown>): ClientFrame | undefined {
  if (typeof value.id !== 'string' || value.id === '') return undefined;
  if (value.ok === true) {
    return {
      ch: 'res',
      id: value.id,
      ok: true,
      result: value.result,
      ...(typeof value.revision === 'number' ? { revision: value.revision } : {}),
    };
  }
  if (value.ok === false && isActionErrorCode(value.code) && typeof value.message === 'string') {
    return { ch: 'res', id: value.id, ok: false, code: value.code, message: value.message };
  }
  return undefined;
}

/** 解析 `ready`;形状不对返回 undefined。 */
function parseReady(value: Record<string, unknown>): ClientFrame | undefined {
  if (typeof value.path !== 'string' || value.path === '') return undefined;
  const paths = value.paths;
  if (!Array.isArray(paths) || !paths.every((path) => typeof path === 'string')) return undefined;
  if (!Array.isArray(value.actions) || !Array.isArray(value.indicatorEngines)) return undefined;
  if (typeof value.epoch !== 'number' || !Number.isFinite(value.epoch)) return undefined;
  const sessionId = optionalText(value.sessionId);
  const workspace = optionalText(value.workspace);
  if (sessionId === null || workspace === null) return undefined;
  return {
    ch: 'evt',
    topic: 'ready',
    path: value.path,
    paths: [...(paths as string[])],
    actions: value.actions as InvestActionInfo[],
    indicatorEngines: value.indicatorEngines as IndicatorEngineInfo[],
    epoch: value.epoch,
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(workspace === undefined ? {} : { workspace }),
  };
}

/**
 * 解析一条客户端帧。
 * @param raw - socket 上的原始文本。
 * @returns 认识的帧;非法 JSON 或未知形状返回 undefined(由调用方计数并丢弃)。
 */
export function parseClientFrame(raw: string): ClientFrame | undefined {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  if (value.ch === 'res') return parseReply(value);
  if (value.ch !== 'evt') return undefined;
  if (value.topic === 'ready') return parseReady(value);
  if (value.topic === 'not-ready') return { ch: 'evt', topic: 'not-ready' };
  return undefined;
}

/**
 * 把客户端帧序列化成 socket 文本。
 * @param frame - 帧。
 * @returns JSON 文本。
 */
export function serializeClientFrame(frame: ClientFrame): string {
  return JSON.stringify(frame);
}

/** 解析 `evt`;形状不对返回 undefined。 */
function parseHostEvent(value: Record<string, unknown>): HostFrame | undefined {
  if (value.topic === 'superseded') return { ch: 'evt', topic: 'superseded' };
  if (value.topic === 'navigate') {
    if (typeof value.path !== 'string' || value.path === '') return undefined;
    const sessionId = optionalText(value.sessionId);
    if (sessionId === null) return undefined;
    return {
      ch: 'evt',
      topic: 'navigate',
      path: value.path,
      ...(sessionId === undefined ? {} : { sessionId }),
    };
  }
  if (value.topic === 'display') {
    if (typeof value.action !== 'string' || value.action === '') return undefined;
    return { ch: 'evt', topic: 'display', action: value.action };
  }
  if (value.topic === 'view') {
    if (typeof value.kind !== 'string' || value.kind === '') return undefined;
    const params = value.params;
    if (params !== undefined && (typeof params !== 'object' || params === null || Array.isArray(params))) {
      return undefined;
    }
    const title = optionalText(value.title);
    const sessionId = optionalText(value.sessionId);
    if (title === null || sessionId === null) return undefined;
    return {
      ch: 'evt',
      topic: 'view',
      kind: value.kind,
      ...(params === undefined ? {} : { params: params as Readonly<Record<string, unknown>> }),
      ...(title === undefined ? {} : { title }),
      ...(sessionId === undefined ? {} : { sessionId }),
    };
  }
  return undefined;
}

/**
 * 解析一条宿主帧(浏览器侧)。
 * @param raw - socket 上的原始文本。
 * @returns 认识的帧;非法 JSON 或未知形状返回 undefined。
 */
export function parseHostFrame(raw: string): HostFrame | undefined {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  if (value.ch === 'req') {
    if (typeof value.id !== 'string' || value.id === '') return undefined;
    if (typeof value.action !== 'string' || value.action === '') return undefined;
    return {
      ch: 'req',
      id: value.id,
      action: value.action,
      args: value.args,
      ...(typeof value.deadlineMs === 'number' ? { deadlineMs: value.deadlineMs } : {}),
    };
  }
  if (value.ch !== 'evt') return undefined;
  return parseHostEvent(value);
}

/**
 * 把宿主帧序列化成 socket 文本。
 * @param frame - 帧。
 * @returns JSON 文本。
 */
export function serializeHostFrame(frame: HostFrame): string {
  return JSON.stringify(frame);
}
