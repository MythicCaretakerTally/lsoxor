// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主动作 `canvas.*` —— 建/改名/删画布、加删卡、挪卡改尺寸、拉线断线、改订阅。
 *
 * ## 为什么在宿主
 *
 * 权威是 `<workspace>/.dsh/invest/canvas/<slug>/layout.json`。动作与界面写的是同一份
 * 文件、走同一个存储(所以 CAS 也只有一份)。页面只是它的展示面:后台会话的 agent
 * 不必先把用户的窗口切到画布页。
 *
 * ## 与界面等价
 *
 * 每条动作只做「读文档 → 一个 `shared/canvas.ts` 的纯编辑 → CAS 保存」。界面上的每一次
 * 拖动/连线调的是**同一个纯函数**(经 HTTP 保存),所以不存在「agent 能拉线、界面不能」
 * 或相反的情况。
 *
 * @module dsh-invest-canvas/host/actions
 */

import type { ActionRegistry, InvestAction } from 'dsh-invest';
import type { ActionRunContext } from 'dsh-invest';
import {
  addCard,
  CanvasShapeError,
  connectCards,
  disconnectCards,
  moveCard,
  normalizeSubscription,
  patchCard,
  removeCard,
  renameCanvas,
  resizeCard,
  setSubscription,
  type CanvasDocument,
  type CanvasSubscription,
  type CanvasSide,
} from '../shared/canvas.ts';
import { applyCanvasOps, canvasOpsOf, CANVAS_MAX_OPS } from '../shared/ops.ts';
import { CanvasStoreError, type CanvasStore } from './store.ts';

/** 动作失败码:能原样交给核心的只有这两个;其余折成 `not-implemented`。 */
type CanvasActionCode = 'bad-args' | 'stale-revision' | 'not-implemented';

/** 带码的失败。 */
class CanvasActionError extends Error {
  readonly code: CanvasActionCode;
  readonly revision?: number;

  constructor(code: CanvasActionCode, message: string, revision?: number) {
    super(message);
    this.name = 'CanvasActionError';
    this.code = code;
    if (revision !== undefined) this.revision = revision;
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 把存储/形状错误翻成动作码。 */
function translate(error: unknown): never {
  if (error instanceof CanvasStoreError) {
    if (error.code === 'bad-args' || error.code === 'stale-revision') throw error;
    if (error.code === 'not-found') throw new CanvasActionError('bad-args', error.message);
    // 磁盘/权限/坏文件不是「参数写错了」:折成 not-implemented,agent 不该反复改参数。
    throw new CanvasActionError('not-implemented', error.message);
  }
  if (error instanceof CanvasShapeError) {
    throw new CanvasActionError('bad-args', error.message);
  }
  throw new CanvasActionError('bad-args', describeError(error));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function argsOf(value: unknown): Record<string, unknown> {
  if (value === undefined || value === null) return {};
  if (!isPlainObject(value)) throw new CanvasActionError('bad-args', '参数必须是对象');
  return value;
}

function text(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new CanvasActionError('bad-args', `参数 ${key} 必须是非空字符串`);
  }
  return value.trim();
}

function optionalText(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new CanvasActionError('bad-args', `参数 ${key} 必须是字符串`);
  return value.trim() === '' ? undefined : value.trim();
}

function numberArg(args: Record<string, unknown>, key: string): number {
  const value = args[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new CanvasActionError('bad-args', `参数 ${key} 必须是有限数字`);
  }
  return value;
}

function optionalNumber(args: Record<string, unknown>, key: string): number | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new CanvasActionError('bad-args', `参数 ${key} 必须是有限数字`);
  }
  return value;
}

function optionalBoolean(args: Record<string, unknown>, key: string): boolean | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw new CanvasActionError('bad-args', `参数 ${key} 必须是布尔`);
  return value;
}

function optionalObject(args: Record<string, unknown>, key: string): Record<string, unknown> | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (!isPlainObject(value)) throw new CanvasActionError('bad-args', `参数 ${key} 必须是对象`);
  return value;
}

function subscriptionArg(args: Record<string, unknown>, key: string): CanvasSubscription | null | undefined {
  if (!(key in args)) return undefined;
  const value = args[key];
  if (value === null) return null;
  try {
    return normalizeSubscription(value, key);
  } catch (error) {
    throw new CanvasActionError('bad-args', describeError(error));
  }
}

function sideArg(value: unknown, key: string): CanvasSide | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (value === 'left' || value === 'right' || value === 'top' || value === 'bottom') return value;
  throw new CanvasActionError('bad-args', `参数 ${key} 只允许 left / right / top / bottom`);
}

/** 动作依赖:存储与工作区解析。 */
export interface CanvasActionDeps {
  readonly store: CanvasStore;
  /** 兜底工作区(动作上下文没有 cwd 时);缺省读 `DSH_INVEST_WORKSPACE`。 */
  readonly env?: () => string | undefined;
}

/** 一次动作的结果:整份文档 + 目标 slug。 */
interface DocumentResult {
  readonly slug: string;
  readonly document: CanvasDocument;
}

/** 解析动作的工作区:cwd → env。两者都没有就是参数错。 */
function workspaceOf(context: ActionRunContext | undefined, env: () => string | undefined): string {
  const cwd = context?.cwd;
  if (typeof cwd === 'string' && cwd !== '') return cwd;
  const configured = env();
  if (typeof configured === 'string' && configured.trim() !== '') return configured.trim();
  throw new CanvasActionError('bad-args', '这次调用没有工作区(cwd 缺席),无法决定画布落在哪里');
}

/** 读 → 改 → CAS 保存的公共骨架。 */
async function edit(
  workspace: string,
  store: CanvasStore,
  canvas: string,
  mutate: (document: CanvasDocument) => CanvasDocument,
): Promise<DocumentResult> {
  const document = await store.load(workspace, canvas);
  const next = mutate(document);
  const saved = await store.save(workspace, canvas, next, document.revision);
  return { slug: canvas, document: saved };
}

const CANVAS_ARG = {
  type: 'string',
  description: '画布的 slug(目录名);用 canvas.list 查看',
} as const;

const CARD_ARG = {
  type: 'string',
  description: '卡片 id(如 c-1)',
} as const;

/** 每条动作共用的目的地提示:做完用户可以去看画布。 */
const DISPLAY_AT = 'canvas';

/**
 * 注册全部 `canvas.*` 动作。
 * @param registry - 核心的宿主动作注册表。
 * @param deps - 存储与工作区兜底。
 * @returns 幂等撤销函数。
 */

/** 旧核心没有 describe 时跳过工具描述说明。 */
function describeGroup(registry: ActionRegistry, id: string, text: string): (() => void) | undefined {
  const face = registry as { describe?: (id: string, text: string) => () => void };
  return typeof face.describe === 'function' ? face.describe(id, text) : undefined;
}

export function registerCanvasActions(registry: ActionRegistry, deps: CanvasActionDeps): () => void {
  const env = deps.env ?? (() => process.env['DSH_INVEST_WORKSPACE']);
  const store = deps.store;
  const disposers: Array<() => void> = [];
  const hint = describeGroup(registry, 'canvas', '画布:canvas.*;先 canvas.get 读 revision,再 apply_ops;卡片操作走 canvas.*_card。');
  if (hint !== undefined) disposers.push(hint);

  const action = (one: InvestAction): void => {
    disposers.push(registry.register(one));
  };

  /** 一次带存储翻译的动作。 */
  const run = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (error) {
      translate(error);
    }
  };

  action({
    name: 'canvas.list',
    side: 'host',
    class: 'display',
    title: '列出一个工作区里的画布(名字、卡片数、最近更新时间)',
    args: { type: 'object', properties: {} },
    displayAt: DISPLAY_AT,
    idempotency: 'pure',
    async run(args, context) {
      return run(async () => {
        argsOf(args);
        const workspace = workspaceOf(context, env);
        const canvases = await store.list(workspace);
        return { workspace, canvases };
      });
    },
  });

  action({
    name: 'canvas.get',
    side: 'host',
    class: 'display',
    title: '读一份画布文档(cards / edges / 订阅 / 视图)',
    args: { type: 'object', properties: { canvas: CANVAS_ARG }, required: ['canvas'] },
    displayAt: DISPLAY_AT,
    idempotency: 'pure',
    async run(args, context) {
      return run(async () => {
        const value = argsOf(args);
        const canvas = text(value, 'canvas');
        const document = await store.load(workspaceOf(context, env), canvas);
        return { slug: canvas, document };
      });
    },
  });

  action({
    name: 'canvas.create',
    side: 'host',
    class: 'display',
    title: '新建一张画布',
    args: {
      type: 'object',
      properties: { name: { type: 'string', description: '画布名;缺省 Canvas' } },
    },
    displayAt: DISPLAY_AT,
    idempotency: 'mutable',
    async run(args, context) {
      return run(async () => {
        const value = argsOf(args);
        const name = optionalText(value, 'name');
        const created = await store.create(workspaceOf(context, env), name === undefined ? {} : { name });
        return created;
      });
    },
  });

  action({
    name: 'canvas.rename',
    side: 'host',
    class: 'display',
    title: '给画布改名(目录 slug 不变)',
    args: {
      type: 'object',
      properties: { canvas: CANVAS_ARG, name: { type: 'string' } },
      required: ['canvas', 'name'],
    },
    displayAt: DISPLAY_AT,
    idempotency: 'mutable',
    async run(args, context) {
      return run(async () => {
        const value = argsOf(args);
        const canvas = text(value, 'canvas');
        return edit(workspaceOf(context, env), store, canvas, (document) => renameCanvas(document, value['name']));
      });
    },
  });

  action({
    name: 'canvas.delete',
    side: 'host',
    class: 'display',
    title: '删除一张画布(目录移进 .trash,可找回)',
    args: { type: 'object', properties: { canvas: CANVAS_ARG }, required: ['canvas'] },
    displayAt: DISPLAY_AT,
    idempotency: 'mutable',
    async run(args, context) {
      return run(async () => {
        const value = argsOf(args);
        const canvas = text(value, 'canvas');
        const removed = await store.remove(workspaceOf(context, env), canvas);
        if (!removed) throw new CanvasActionError('bad-args', `没有这个画布:${canvas}`);
        return { slug: canvas, removed: true };
      });
    },
  });

  action({
    name: 'canvas.apply_ops',
    side: 'host',
    class: 'display',
    title: '批量改画布:一次事务应用多条操作(加删卡 / 挪卡改尺寸 / 连线 / 改订阅),最多 200 条',
    args: {
      type: 'object',
      properties: {
        canvas: CANVAS_ARG,
        ops: {
          type: 'array',
          description: `操作数组,最多 ${CANVAS_MAX_OPS} 条;type 支持 add_card / remove_card / move_card / resize_card / update_card / connect / disconnect / set_subscription`,
          items: { type: 'object' },
        },
      },
      required: ['canvas', 'ops'],
    },
    displayAt: DISPLAY_AT,
    idempotency: 'mutable',
    async run(args, context) {
      return run(async () => {
        const value = argsOf(args);
        const canvas = text(value, 'canvas');
        const ops = canvasOpsOf(value['ops']);
        const workspace = workspaceOf(context, env);
        const current = await store.load(workspace, canvas);
        const { document, summary } = applyCanvasOps(current, ops);
        const saved = await store.save(workspace, canvas, document, current.revision);
        return { slug: canvas, summary, document: saved };
      });
    },
  });

  action({
    name: 'canvas.add_card',
    side: 'host',
    class: 'display',
    title: '往画布上加一张卡(类型 + 坐标 + 可选订阅)',
    args: {
      type: 'object',
      properties: {
        canvas: CANVAS_ARG,
        type: { type: 'string', description: '卡片类型:quote / watchlist / kline / session / note / agent,或下游注册的 id' },
        x: { type: 'number' },
        y: { type: 'number' },
        w: { type: 'number' },
        h: { type: 'number' },
        title: { type: 'string' },
        config: { type: 'object', description: '类型专属配置(标的、周期、笔记正文、renderer id……)' },
        subscription: {
          type: 'object',
          description: '数据集订阅 { id, scene?, params?, sceneParams? };场景在册时由宿主自动选 provider',
        },
      },
      required: ['canvas', 'type'],
    },
    displayAt: DISPLAY_AT,
    idempotency: 'mutable',
    async run(args, context) {
      return run(async () => {
        const value = argsOf(args);
        const canvas = text(value, 'canvas');
        const type = text(value, 'type');
        const subscription = subscriptionArg(value, 'subscription');
        const config = optionalObject(value, 'config');
        const created = await edit(workspaceOf(context, env), store, canvas, (document) => {
          const result = addCard(document, {
            type,
            ...(optionalText(value, 'title') === undefined ? {} : { title: optionalText(value, 'title') }),
            ...(optionalNumber(value, 'x') === undefined ? {} : { x: optionalNumber(value, 'x') }),
            ...(optionalNumber(value, 'y') === undefined ? {} : { y: optionalNumber(value, 'y') }),
            ...(optionalNumber(value, 'w') === undefined ? {} : { w: optionalNumber(value, 'w') }),
            ...(optionalNumber(value, 'h') === undefined ? {} : { h: optionalNumber(value, 'h') }),
            ...(subscription === undefined || subscription === null ? {} : { subscription }),
            ...(config === undefined ? {} : { config }),
          });
          return result.document;
        });
        const card = created.document.cards[created.document.cards.length - 1];
        return { ...created, card };
      });
    },
  });

  action({
    name: 'canvas.remove_card',
    side: 'host',
    class: 'display',
    title: '删一张卡(与它相连的线一起删)',
    args: { type: 'object', properties: { canvas: CANVAS_ARG, card: CARD_ARG }, required: ['canvas', 'card'] },
    displayAt: DISPLAY_AT,
    idempotency: 'mutable',
    async run(args, context) {
      return run(async () => {
        const value = argsOf(args);
        const canvas = text(value, 'canvas');
        const card = text(value, 'card');
        let removedEdges: readonly string[] = [];
        const result = await edit(workspaceOf(context, env), store, canvas, (document) => {
          const removal = removeCard(document, card);
          removedEdges = removal.removedEdges;
          return removal.document;
        });
        return { ...result, removedEdges };
      });
    },
  });

  action({
    name: 'canvas.move_card',
    side: 'host',
    class: 'display',
    title: '挪一张卡(画布坐标)',
    args: {
      type: 'object',
      properties: { canvas: CANVAS_ARG, card: CARD_ARG, x: { type: 'number' }, y: { type: 'number' } },
      required: ['canvas', 'card', 'x', 'y'],
    },
    displayAt: DISPLAY_AT,
    idempotency: 'mutable',
    async run(args, context) {
      return run(async () => {
        const value = argsOf(args);
        const canvas = text(value, 'canvas');
        const card = text(value, 'card');
        const x = numberArg(value, 'x');
        const y = numberArg(value, 'y');
        return edit(workspaceOf(context, env), store, canvas, (document) => moveCard(document, card, x, y));
      });
    },
  });

  action({
    name: 'canvas.resize_card',
    side: 'host',
    class: 'display',
    title: '改一张卡的尺寸(小于该类型最小值时夹到最小值)',
    args: {
      type: 'object',
      properties: { canvas: CANVAS_ARG, card: CARD_ARG, w: { type: 'number' }, h: { type: 'number' } },
      required: ['canvas', 'card', 'w', 'h'],
    },
    displayAt: DISPLAY_AT,
    idempotency: 'mutable',
    async run(args, context) {
      return run(async () => {
        const value = argsOf(args);
        const canvas = text(value, 'canvas');
        const card = text(value, 'card');
        const w = numberArg(value, 'w');
        const h = numberArg(value, 'h');
        return edit(workspaceOf(context, env), store, canvas, (document) => resizeCard(document, card, w, h));
      });
    },
  });

  action({
    name: 'canvas.update_card',
    side: 'host',
    class: 'display',
    title: '改卡片的标题 / 启用 / 层叠 / 配置',
    args: {
      type: 'object',
      properties: {
        canvas: CANVAS_ARG,
        card: CARD_ARG,
        title: { type: ['string', 'null'], description: 'null = 恢复类型名' },
        enabled: { type: 'boolean' },
        z: { type: 'integer' },
        config: { type: 'object' },
      },
      required: ['canvas', 'card'],
    },
    displayAt: DISPLAY_AT,
    idempotency: 'mutable',
    async run(args, context) {
      return run(async () => {
        const value = argsOf(args);
        const canvas = text(value, 'canvas');
        const card = text(value, 'card');
        const title = 'title' in value
          ? (value['title'] === null ? null : text(value, 'title'))
          : undefined;
        const enabled = optionalBoolean(value, 'enabled');
        const z = optionalNumber(value, 'z');
        const config = optionalObject(value, 'config');
        return edit(workspaceOf(context, env), store, canvas, (document) => patchCard(document, card, {
          ...(title === undefined ? {} : { title }),
          ...(enabled === undefined ? {} : { enabled }),
          ...(z === undefined ? {} : { z }),
          ...(config === undefined ? {} : { config }),
        }));
      });
    },
  });

  action({
    name: 'canvas.connect',
    side: 'host',
    class: 'display',
    title: '在两张卡之间拉一条有向线(前因 → 后果)',
    args: {
      type: 'object',
      properties: {
        canvas: CANVAS_ARG,
        from: CARD_ARG,
        to: CARD_ARG,
        fromSide: { type: 'string', enum: ['left', 'right', 'top', 'bottom'] },
        toSide: { type: 'string', enum: ['left', 'right', 'top', 'bottom'] },
        label: { type: 'string' },
      },
      required: ['canvas', 'from', 'to'],
    },
    displayAt: DISPLAY_AT,
    idempotency: 'mutable',
    async run(args, context) {
      return run(async () => {
        const value = argsOf(args);
        const canvas = text(value, 'canvas');
        const from = text(value, 'from');
        const to = text(value, 'to');
        const fromSide = sideArg(value['fromSide'], 'fromSide');
        const toSide = sideArg(value['toSide'], 'toSide');
        const label = optionalText(value, 'label');
        let edgeId = '';
        const result = await edit(workspaceOf(context, env), store, canvas, (document) => {
          const connected = connectCards(document, {
            from,
            to,
            ...(fromSide === undefined ? {} : { fromSide }),
            ...(toSide === undefined ? {} : { toSide }),
            ...(label === undefined ? {} : { label }),
          });
          edgeId = connected.edge.id;
          return connected.document;
        });
        return { ...result, edgeId };
      });
    },
  });

  action({
    name: 'canvas.disconnect',
    side: 'host',
    class: 'display',
    title: '断一条线',
    args: { type: 'object', properties: { canvas: CANVAS_ARG, edge: { type: 'string' } }, required: ['canvas', 'edge'] },
    displayAt: DISPLAY_AT,
    idempotency: 'mutable',
    async run(args, context) {
      return run(async () => {
        const value = argsOf(args);
        const canvas = text(value, 'canvas');
        const edge = text(value, 'edge');
        return edit(workspaceOf(context, env), store, canvas, (document) => disconnectCards(document, edge));
      });
    },
  });

  action({
    name: 'canvas.set_subscription',
    side: 'host',
    class: 'display',
    title: '改一张卡的数据订阅(null = 取消订阅)',
    args: {
      type: 'object',
      properties: {
        canvas: CANVAS_ARG,
        card: CARD_ARG,
        subscription: { type: ['object', 'null'] },
      },
      required: ['canvas', 'card', 'subscription'],
    },
    displayAt: DISPLAY_AT,
    idempotency: 'mutable',
    async run(args, context) {
      return run(async () => {
        const value = argsOf(args);
        const canvas = text(value, 'canvas');
        const card = text(value, 'card');
        const subscription = subscriptionArg(value, 'subscription');
        if (subscription === undefined) throw new CanvasActionError('bad-args', '缺少 subscription');
        return edit(workspaceOf(context, env), store, canvas, (document) => setSubscription(document, card, subscription));
      });
    },
  });

  return () => {
    for (const dispose of disposers.reverse()) {
      try {
        dispose();
      } catch {
        /* 已清理 */
      }
    }
  };
}
