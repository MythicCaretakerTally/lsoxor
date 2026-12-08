// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主动作:`home.cards.list` / `home.cards.set` / `home.cards.reset`。
 *
 * 卡片调整做成**宿主动作**而不是客户端动作:布局权威在宿主的 SQLite 里,agent 不该
 * 为了改一次顺序就要求页面在场。三条动作注册进核心的 `investActions` 注册表,由唯一的
 * `invest_action` 工具在运行期发现 —— 不另加工具。
 *
 * 这一层刻意薄:参数解析(把 wire 上的任意 JSON 收窄成 {@link HomeLayoutPatch})、
 * 结果投影、失败码翻译。**完整排列、CAS、补行**都在服务层,这里不重算一遍 —— 两份判断
 * 迟早会给出两个答案。
 *
 * ## 失败码
 *
 * · `bad-args`:参数形状不对,或服务说 `order` 不是当前目录的完整排列;
 * · `stale-revision`:别处刚写过,`revision` 带上撞见的值,agent 重读后重做;
 * · `storage-unavailable`:其余读写失败(库打不开/磁盘/锁/已释放)。路由层按它回 503。
 *   核心的 `ActionErrorCode` 是封闭集合,没有这个码,所以工具层会把它折成
 *   `script-error` —— 与 Spec §11.5 给 agent 的说法一致(「DB 写失败,不要重试」)。
 *
 * @module dsh-invest-home/host/actions
 */

import type { ActionRegistry, InvestAction } from 'dsh-invest';
import type { HomeBoard } from '../shared/boards.ts';
import { homeBoardOf } from '../shared/boards.ts';
import type { HomeCardView } from '../shared/cards.ts';
import type {
  HomeLayoutPatch,
  HomeLayoutSnapshot,
  InvestHomeCardsService,
} from './registry.ts';

/** 一次读/写之后交给 agent 的清单。`surface` 永远是 `unknown`:宿主不知道客户端选了哪个发现面。 */
export interface HomeCardsActionView {
  /** 改的是哪一个面(发现页 / 热榜)。 */
  readonly board: HomeBoard;
  readonly revision: number;
  readonly status: 'ready' | 'unavailable';
  readonly persisted: boolean;
  /** 宿主不知道客户端选了哪个发现面 —— 明说不假装知道。 */
  readonly surface: 'unknown';
  /** 卡片清单。默认是摘要行;`detail:"full"` 时是完整 HomeCardView。 */
  readonly views: readonly unknown[];
}

/** 本模块会主动抛的失败码(含一个不在核心封闭集合里的存储码,见文件头)。 */
type HomeActionFailureCode = 'bad-args' | 'stale-revision' | 'storage-unavailable';

/** 造一个带失败码的错误。工具层只读 `code`(以及 `stale-revision` 的 `revision`)。 */
function codedError(
  code: HomeActionFailureCode,
  message: string,
  revision?: number,
): Error & { code: HomeActionFailureCode; revision?: number } {
  const error = new Error(message) as Error & { code: HomeActionFailureCode; revision?: number };
  error.code = code;
  if (revision !== undefined) error.revision = revision;
  return error;
}

/** 把异常折成一句可读文本(不 value-import 核心的 describeError)。 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 普通 JSON 对象(`JSON.parse` 的结果可以,数组/类实例不行)。 */
function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * 把服务/DB 抛的东西翻成动作的错误码。
 *
 * 服务已经把 `bad-args` / `stale-revision` 打在错误上(`BadLayoutArgsError` /
 * `StaleLayoutRevisionError`),所以这里原样放行;其余一律是存储故障 —— 不能让一次
 * 「磁盘满了」以 `script-error` 出现在 agent 眼前,那会被理解成「参数写错了」。
 */
function translate(error: unknown): never {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'bad-args' || code === 'stale-revision') throw error;
  throw codedError('storage-unavailable', `发现页布局读写失败:${describeError(error)}`);
}

/** 可选的卡片面;认不出是 `bad-args`。 */
function optionalBoard(value: unknown): HomeBoard | undefined {
  if (value === undefined) return undefined;
  const board = homeBoardOf(value);
  if (board === undefined) throw codedError('bad-args', "board 只允许 'discover'");
  return board;
}

/** 可选的非负整数。 */
function optionalRevision(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw codedError('bad-args', 'baseRevision 必须是非负整数');
  }
  return value;
}

/** 可选的完整排列。重复/缺项归服务判断(它持有目录),这里只管每项是不是非空字符串。 */
function optionalOrder(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw codedError('bad-args', 'order 必须是字符串数组');
  return value.map((one) => {
    if (typeof one !== 'string' || one === '') {
      throw codedError('bad-args', 'order 里的每一项都必须是非空字符串');
    }
    return one;
  });
}

/** 可选的按 id 补丁;未知字段忽略(向前兼容),这里只留服务认识的 `enabled` / `span`。 */
function optionalCards(value: unknown): HomeLayoutPatch['cards'] {
  if (value === undefined) return undefined;
  if (!isPlainObject(value)) throw codedError('bad-args', 'cards 必须是对象');
  const cards: Record<string, { enabled?: boolean; span?: 1 | 2; selected?: string }> = {};
  for (const [id, change] of Object.entries(value)) {
    if (!isPlainObject(change)) throw codedError('bad-args', `cards['${id}'] 必须是对象`);
    const enabled = change['enabled'];
    const span = change['span'];
    if (enabled !== undefined && typeof enabled !== 'boolean') {
      throw codedError('bad-args', `cards['${id}'].enabled 必须是布尔`);
    }
    if (span !== undefined && span !== 1 && span !== 2) {
      throw codedError('bad-args', `cards['${id}'].span 只允许 1 或 2`);
    }
    cards[id] = {
      ...(enabled === undefined ? {} : { enabled }),
      ...(span === undefined ? {} : { span: span as 1 | 2 }),
    };
  }
  return cards;
}

/**
 * 把 wire 上的任意值收窄成一份布局补丁 —— agent 与 HTTP 写路由共用这一份判断。
 *
 * `order` 与 `cards` 都可省略:`{}` / `cards: {}` 这种**空写**由服务层识别为「没有变化」
 * 并返回当前快照(不涨 revision),而 `baseRevision` 过期时仍是 `stale-revision`。
 * 这里只判形状,不判「值不值得写」。
 * @param value - 参数原样(来自工具或请求体)。
 * @returns 已收窄的补丁。
 * @throws 带 `code: 'bad-args'` 的错误。
 */
export function layoutPatchOf(value: unknown): HomeLayoutPatch {
  if (!isPlainObject(value)) {
    throw codedError('bad-args', '参数必须是对象 { baseRevision?, order?, cards? }');
  }
  const board = optionalBoard(value['board']);
  const baseRevision = optionalRevision(value['baseRevision']);
  const order = optionalOrder(value['order']);
  const cards = optionalCards(value['cards']);
  return {
    ...(board === undefined ? {} : { board }),
    ...(baseRevision === undefined ? {} : { baseRevision }),
    ...(order === undefined ? {} : { order }),
    ...(cards === undefined ? {} : { cards }),
  };
}

/**
 * reset 的参数:只关心可选的 `baseRevision`;省略等于无条件重置。
 *
 * 与 {@link layoutPatchOf} 一起给 HTTP 写路由复用 —— 「baseRevision 长什么样」只有
 * 一份判断,动作与路由才不会对同一个值给出两个答案。
 * @param value - 参数原样。
 * @returns 收窄后的参数。
 * @throws 带 `code: 'bad-args'` 的错误。
 */
export function layoutResetArgsOf(value: unknown): { readonly baseRevision?: number; readonly board?: HomeBoard } {
  if (value === undefined) return {};
  if (!isPlainObject(value)) throw codedError('bad-args', '参数必须是对象 { baseRevision?, board? }');
  const baseRevision = optionalRevision(value['baseRevision']);
  const board = optionalBoard(value['board']);
  return {
    ...(baseRevision === undefined ? {} : { baseRevision }),
    ...(board === undefined ? {} : { board }),
  };
}

/**
 * 卡片摘要行:够认出是哪张、开没开、在第几位。
 *
 * dataset/scene/variants 与双语 description 只在 `detail:"full"` 时给 —— 它们
 * 是布置卡片面的细节,不是「有哪些卡」的答案。
 * @param card - 完整视图行。
 * @returns 精简行。
 */
function compactCardOf(card: HomeCardView): Record<string, unknown> {
  return {
    id: card.id,
    local: card.local,
    name: card.name,
    enabled: card.enabled,
    available: card.available,
    position: card.position,
    span: card.span,
    ...(card.provider === undefined ? {} : { provider: card.provider }),
    ...(card.reason === undefined ? {} : { reason: card.reason }),
  };
}

/**
 * 把服务快照投影成 agent 看到的清单。
 * @param snapshot - 服务快照。
 * @param full - true = 完整视图(兼容旧行为)。
 * @returns 动作结果。
 */
function viewOf(snapshot: HomeLayoutSnapshot, full = false): HomeCardsActionView & Record<string, unknown> {
  return {
    board: snapshot.board ?? 'discover',
    revision: snapshot.revision,
    status: snapshot.status,
    persisted: snapshot.persisted,
    surface: 'unknown',
    count: snapshot.catalog.length,
    views: full ? snapshot.catalog : snapshot.catalog.map(compactCardOf),
  };
}

/** 三条动作共用的目的地。「做完用户可以去看首页」只是建议,不等页面。 */
const DISPLAY_AT = 'home';

/** `home.cards.set` 的参数 schema(agent 靠它自检)。 */
const BOARD_SCHEMA = {
  type: 'string',
  enum: ['discover'],
  description: "卡片面:discover(发现页,缺省)",
} as const;

const SET_ARGS = {
  type: 'object',
  properties: {
    board: BOARD_SCHEMA,
    baseRevision: {
      type: 'integer',
      minimum: 0,
      description: '上一次读到的 revision;给了就做冲突检查(不等于当前值回 stale-revision)',
    },
    order: {
      type: 'array',
      items: { type: 'string' },
      description: '当前卡片集合（期望目录 + 已注册，含禁用卡）的完整 local 排列，各出现一次',
    },
    cards: {
      type: 'object',
      description: "按 local 打补丁:{ '<local>': { enabled?: boolean, span?: 1|2, selected?: '<full card id>' } }",
    },
  },
} as const;

/** `home.cards.reset` 的参数 schema。 */
const RESET_ARGS = {
  type: 'object',
  properties: {
    board: BOARD_SCHEMA,
    baseRevision: {
      type: 'integer',
      minimum: 0,
      description: '给了就做冲突检查;不给则无条件重置(可覆盖读不出来的坏库)',
    },
  },
} as const;

/** `home.cards.list` 的参数:按面过滤,或用 detail 放大。 */
const LIST_ARGS = {
  type: 'object',
  properties: {
    board: BOARD_SCHEMA,
    detail: { type: 'string', enum: ['compact', 'full'], description: 'full = 带 dataset/scene/variants 与双语描述的完整行' },
  },
} as const;

/**
 * 把三条卡片动作注册进宿主动作注册表。
 * @param registry - 核心的 `investActions` 注册表。
 * @param service - 宿主卡片服务(DB + 目录 + 通知)。
 * @returns 幂等撤销函数:撤销时三条一起摘掉,不动别人注册的动作。
 */

/** 旧核心没有 describe 时跳过工具描述说明。 */
function describeGroup(registry: ActionRegistry, id: string, text: string): (() => void) | undefined {
  const face = registry as { describe?: (id: string, text: string) => () => void };
  return typeof face.describe === 'function' ? face.describe(id, text) : undefined;
}

export function registerHomeCardActions(
  registry: ActionRegistry,
  service: InvestHomeCardsService,
): () => void {
  const disposers: Array<() => void> = [];
  const hint = describeGroup(registry, 'home', '首页卡片:home.cards.*;调整卡片面与顺序,display 动作,结果在首页看。');
  if (hint !== undefined) disposers.push(hint);

  const list: InvestAction = {
    name: 'home.cards.list',
    side: 'host',
    class: 'display',
    title: '列出卡片面(发现页/热榜)的卡片:顺序、启停、跨度与可用性(默认摘要)',
    args: LIST_ARGS,
    displayAt: DISPLAY_AT,
    idempotency: 'pure',
    timeoutMs: 10_000,
    async run(args) {
      try {
        const full = isPlainObject(args) ? args['detail'] === 'full' : false;
        return viewOf(
          await service.readLayout(optionalBoard(isPlainObject(args) ? args['board'] : undefined)),
          full,
        );
      } catch (error) {
        translate(error);
      }
    },
  };

  const set: InvestAction = {
    name: 'home.cards.set',
    side: 'host',
    class: 'display',
    title: '调整卡片面(发现页/热榜)的卡片:改顺序、启停与跨度(带 baseRevision)',
    args: SET_ARGS,
    displayAt: DISPLAY_AT,
    idempotency: 'mutable',
    timeoutMs: 10_000,
    async run(args) {
      const patch = layoutPatchOf(args);
      try {
        return viewOf(await service.setLayout(patch));
      } catch (error) {
        translate(error);
      }
    },
  };

  const reset: InvestAction = {
    name: 'home.cards.reset',
    side: 'host',
    class: 'display',
    title: '恢复某个卡片面(发现页/热榜)的默认布局(可覆盖损坏的布局库)',
    args: RESET_ARGS,
    displayAt: DISPLAY_AT,
    idempotency: 'mutable',
    timeoutMs: 10_000,
    async run(args) {
      const { baseRevision, board } = layoutResetArgsOf(args);
      try {
        return viewOf(await service.resetLayout(baseRevision, board));
      } catch (error) {
        translate(error);
      }
    },
  };

  const release = (): void => {
    /*
     * 逆序撤销,并且先摘掉数组再逐个调用:同 id 已注册会抛,带着一个半成功状态退出
     * 会让调用方分不清「撤了几个」。
     */
    for (const dispose of disposers.splice(0).reverse()) {
      try {
        dispose();
      } catch {
        // 撤销失败不该再抛:卸载路径上抛错会连累同一 fiber 的其它清理。
      }
    }
  };

  try {
    disposers.push(registry.register(list));
    disposers.push(registry.register(set));
    disposers.push(registry.register(reset));
  } catch (error) {
    // 半成功最糟:agent 会看到「一条能跑、两条同名已被占用」。先撤干净再抛。
    release();
    throw error;
  }

  return release;
}
