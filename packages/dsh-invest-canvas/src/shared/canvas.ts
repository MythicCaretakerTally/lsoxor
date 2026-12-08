// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 画布文档的**双半共享模型**:`<workspace>/.dsh/invest/canvas/<slug>/layout.json`。
 *
 * 只放纯数据与纯函数(校验、编辑、几何),不碰 fs、不碰 React。宿主动作、HTTP 路由与
 * 浏览器半都 import 这一份,于是「挪一张卡」在界面与 agent 两条入口上是同一段判断。
 *
 * ## 为什么坐标是画布坐标而不是屏幕坐标
 *
 * 一张卡的位置与用户当时的窗口大小无关。视图(pan/zoom)单独存在 `view` 里,缩放/平移
 * 只改它 —— 否则「换台机器打开,卡片全挤在一起」。
 *
 * ## 卡片类型是开放字符串
 *
 * 内置类型只提供默认尺寸与最小尺寸;下游插件注册的类型 id 同样合法。这里不校验
 * 「类型必须已注册」:渲染器是浏览器半的东西,而文档可能在没装那个插件的机器上被读过。
 * 渲染时找不到类型就画占位,不把整份画布判成损坏。
 *
 * @module dsh-invest-canvas/shared/canvas
 */

/** 文档版本;形状不兼容时 +1。 */
export const CANVAS_DOC_VERSION = 1;

/** 一个画布最多多少张卡 / 多少条线。超过它只可能是脚本失控。 */
export const CANVAS_MAX_CARDS = 200;
export const CANVAS_MAX_EDGES = 400;

/** 画布名上限(字符)。 */
export const CANVAS_MAX_NAME = 80;

/** 卡片标题上限(字符)。 */
export const CANVAS_MAX_TITLE = 80;

/** 单份 `layout.json` 的硬上限:超过它不解析,直接判不可读。 */
export const CANVAS_MAX_DOC_BYTES = 2 * 1024 * 1024;

/** 网格吸附的默认格宽(px)与允许范围。 */
export const CANVAS_DEFAULT_SNAP = 16;
export const CANVAS_MIN_SNAP = 4;
export const CANVAS_MAX_SNAP = 64;

/** 视图缩放的允许范围。 */
export const CANVAS_MIN_ZOOM = 0.25;
export const CANVAS_MAX_ZOOM = 2.5;

/** 坐标允许范围:防止一份坏文件把卡片放到 1e12 之外,再也没法找回来。 */
export const CANVAS_COORD_LIMIT = 100_000;

/** 任意卡片的最小尺寸;具体类型可以更大。 */
export const CANVAS_MIN_CARD_W = 160;
export const CANVAS_MIN_CARD_H = 120;

/** 卡片尺寸上限。 */
export const CANVAS_MAX_CARD_W = 1600;
export const CANVAS_MAX_CARD_H = 1200;

/** 卡片连线的四个连接边。 */
export type CanvasSide = 'left' | 'right' | 'top' | 'bottom';

/** 一张卡片声明的订阅;形状与首页的 `HomeCardDatasetRef` 同一套。 */
export interface CanvasSubscription {
  /** 兜底 dataset 的 id(`<plugin>:<local>`)。 */
  readonly id: string;
  /** 首选场景 id;场景在册且有候选时优先于 `id`。 */
  readonly scene?: string;
  /** dataset 参数。 */
  readonly params?: Readonly<Record<string, unknown>>;
  /** 场景参数;场景与 dataset 参数不同时用。 */
  readonly sceneParams?: Readonly<Record<string, unknown>>;
}

/** 画布上的一张卡。 */
export interface CanvasCard {
  /** 画布内唯一;`c-1` 这类可读 id。 */
  readonly id: string;
  /** 卡片类型 id:内置 `quote` / `watchlist` / `kline` / `session` / `note` / `agent`,或下游注册的任意 id。 */
  readonly type: string;
  /** 用户改过的标题;缺省用类型名。 */
  readonly title?: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** 层叠;越大越靠上。 */
  readonly z: number;
  /** 禁用只是不画,卡片与它的线都留着。 */
  readonly enabled: boolean;
  /** 这张卡自己的数据订阅;纯展示卡(笔记)没有。 */
  readonly subscription?: CanvasSubscription;
  /** 类型专属配置(标的、周期、笔记正文、下游 renderer id……)。 */
  readonly config: Readonly<Record<string, unknown>>;
}

/** 一条有向连线:从 `from` 指向 `to`,表达「前因 → 后果」。 */
export interface CanvasEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly fromSide: CanvasSide;
  readonly toSide: CanvasSide;
  readonly label?: string;
}

/** 吸附设置。 */
export interface CanvasSnap {
  readonly enabled: boolean;
  readonly size: number;
}

/** 视图(pan/zoom);只影响看,不影响文档里的坐标。 */
export interface CanvasView {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

/** 一份画布文档,也就是 `layout.json` 的完整内容。 */
export interface CanvasDocument {
  readonly version: typeof CANVAS_DOC_VERSION;
  readonly name: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  /** 写一次 +1;CAS 用。 */
  readonly revision: number;
  readonly snap: CanvasSnap;
  readonly view: CanvasView;
  readonly cards: readonly CanvasCard[];
  readonly edges: readonly CanvasEdge[];
}

/** 列表里的一项(不含整份文档)。 */
export interface CanvasSummary {
  readonly slug: string;
  readonly name: string;
  readonly cards: number;
  readonly edges: number;
  readonly updatedAt: number;
  readonly revision: number;
}

/** 内置卡片类型的默认尺寸与最小尺寸。 */
export interface CanvasCardTypeMeta {
  readonly type: string;
  readonly minW: number;
  readonly minH: number;
  readonly defaultW: number;
  readonly defaultH: number;
}

/** 内置的六种卡片。下游注册的类型不受这张表限制。 */
export const CANVAS_BUILTIN_CARD_TYPES: readonly CanvasCardTypeMeta[] = Object.freeze([
  { type: 'quote', minW: 240, minH: 140, defaultW: 300, defaultH: 200 },
  { type: 'watchlist', minW: 240, minH: 180, defaultW: 300, defaultH: 240 },
  { type: 'kline', minW: 280, minH: 200, defaultW: 380, defaultH: 260 },
  { type: 'session', minW: 220, minH: 140, defaultW: 280, defaultH: 180 },
  { type: 'note', minW: CANVAS_MIN_CARD_W, minH: CANVAS_MIN_CARD_H, defaultW: 240, defaultH: 160 },
  { type: 'agent', minW: 220, minH: 140, defaultW: 300, defaultH: 200 },
]);

/** 内置类型 id 的联合。 */
export type CanvasBuiltinType = 'quote' | 'watchlist' | 'kline' | 'session' | 'note' | 'agent';

/** 取某个类型的最小/默认尺寸;未知类型退回通用最小值。 */
export function cardTypeMetaOf(type: string): CanvasCardTypeMeta {
  const known = CANVAS_BUILTIN_CARD_TYPES.find((one) => one.type === type);
  return known ?? {
    type,
    minW: CANVAS_MIN_CARD_W,
    minH: CANVAS_MIN_CARD_H,
    defaultW: 280,
    defaultH: 180,
  };
}

/** 请求参数/文件内容不合法。路由折 400,动作折 `bad-args`。 */
export class CanvasShapeError extends Error {
  readonly code: 'bad-args' | 'too-large';

  constructor(code: 'bad-args' | 'too-large', message: string) {
    super(message);
    this.name = 'CanvasShapeError';
    this.code = code;
  }
}

/** 普通 JSON 对象。 */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

const CARD_ID = /^[a-z][a-z0-9-]{0,47}$/;
const CARD_TYPE = /^[a-z0-9][a-z0-9._:-]{0,95}$/;
const EDGE_ID = /^[a-z][a-z0-9-]{0,47}$/;
const SUBS_ID = /^[a-z0-9][a-z0-9._:-]{0,95}$/;

const SIDES: readonly CanvasSide[] = ['left', 'right', 'top', 'bottom'];

function textOf(value: unknown, what: string, max: number): string {
  if (typeof value !== 'string') throw new CanvasShapeError('bad-args', `${what} 必须是字符串`);
  const trimmed = value.trim();
  if (trimmed === '') throw new CanvasShapeError('bad-args', `${what} 不能为空`);
  if ([...trimmed].length > max) throw new CanvasShapeError('bad-args', `${what} 超过 ${max} 个字符`);
  return trimmed;
}

function optionalTextOf(value: unknown, what: string, max: number): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  return textOf(value, what, max);
}

function finiteOf(value: unknown, what: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new CanvasShapeError('bad-args', `${what} 必须是有限数字`);
  }
  return Math.min(max, Math.max(min, Math.round(value * 100) / 100));
}

function integerOf(value: unknown, what: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new CanvasShapeError('bad-args', `${what} 必须是 ${min}..${max} 的整数`);
  }
  return value;
}

function sideOf(value: unknown, what: string, fallback: CanvasSide): CanvasSide {
  if (value === undefined) return fallback;
  if (typeof value === 'string' && (SIDES as readonly string[]).includes(value)) return value as CanvasSide;
  throw new CanvasShapeError('bad-args', `${what} 只允许 ${SIDES.join(' / ')}`);
}

/** 订阅的形状,与首页的 dataset 引用一致。 */
export function normalizeSubscription(value: unknown, what = '订阅'): CanvasSubscription | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isPlainObject(value)) throw new CanvasShapeError('bad-args', `${what} 必须是对象`);
  const id = value['id'];
  if (typeof id !== 'string' || !SUBS_ID.test(id)) {
    throw new CanvasShapeError('bad-args', `${what}.id 必须是 <plugin>:<local> 形状`);
  }
  const scene = value['scene'];
  if (scene !== undefined && (typeof scene !== 'string' || !SUBS_ID.test(scene))) {
    throw new CanvasShapeError('bad-args', `${what}.scene 不合法`);
  }
  const params = value['params'];
  const sceneParams = value['sceneParams'];
  if (params !== undefined && !isPlainObject(params)) {
    throw new CanvasShapeError('bad-args', `${what}.params 必须是对象`);
  }
  if (sceneParams !== undefined && !isPlainObject(sceneParams)) {
    throw new CanvasShapeError('bad-args', `${what}.sceneParams 必须是对象`);
  }
  return {
    id,
    ...(scene === undefined ? {} : { scene }),
    ...(params === undefined ? {} : { params }),
    ...(sceneParams === undefined ? {} : { sceneParams }),
  };
}

/** 配置对象:只收普通 JSON,深度由 JSON 本身保证。 */
function configOf(value: unknown, what: string): Record<string, unknown> {
  if (value === undefined || value === null) return {};
  if (!isPlainObject(value)) throw new CanvasShapeError('bad-args', `${what} 必须是对象`);
  const encoded = JSON.stringify(value);
  if (encoded.length > 32 * 1024) throw new CanvasShapeError('too-large', `${what} 超过 32 KiB`);
  return JSON.parse(encoded) as Record<string, unknown>;
}

/** 一张卡的最小/默认尺寸。 */
function sizeOf(type: string, w: unknown, h: unknown): { w: number; h: number } {
  const meta = cardTypeMetaOf(type);
  const width = w === undefined ? meta.defaultW : finiteOf(w, '卡片宽度', meta.minW, CANVAS_MAX_CARD_W);
  const height = h === undefined ? meta.defaultH : finiteOf(h, '卡片高度', meta.minH, CANVAS_MAX_CARD_H);
  return {
    w: Math.max(meta.minW, width),
    h: Math.max(meta.minH, height),
  };
}

/**
 * 画布名。
 * @param value - 任意输入。
 * @returns 归一后的名字(含长度校验)。
 */
export function canvasNameOf(value: unknown): string {
  return textOf(value, '画布名', CANVAS_MAX_NAME);
}

/** 卡片类型 id。 */
export function cardTypeIdOf(value: unknown): string {
  if (typeof value !== 'string' || !CARD_TYPE.test(value)) {
    throw new CanvasShapeError('bad-args', `卡片类型 id 不合法:${String(value)}`);
  }
  return value;
}

/** 卡片 id。 */
export function cardIdOf(value: unknown): string {
  if (typeof value !== 'string' || !CARD_ID.test(value)) {
    throw new CanvasShapeError('bad-args', `卡片 id 不合法:${String(value)}`);
  }
  return value;
}

/** 连线 id。 */
export function edgeIdOf(value: unknown): string {
  if (typeof value !== 'string' || !EDGE_ID.test(value)) {
    throw new CanvasShapeError('bad-args', `连线 id 不合法:${String(value)}`);
  }
  return value;
}

/** 下一张卡的 id:取现有 `c-<n>` 的最大值 +1,删除后可复用。 */
export function nextCardId(doc: Pick<CanvasDocument, 'cards'>): string {
  let max = 0;
  for (const card of doc.cards) {
    const match = /^c-(\d+)$/.exec(card.id);
    if (match !== null) max = Math.max(max, Number(match[1]));
  }
  return `c-${max + 1}`;
}

/** 下一条线的 id。 */
export function nextEdgeId(doc: Pick<CanvasDocument, 'edges'>): string {
  let max = 0;
  for (const edge of doc.edges) {
    const match = /^e-(\d+)$/.exec(edge.id);
    if (match !== null) max = Math.max(max, Number(match[1]));
  }
  return `e-${max + 1}`;
}

/** 最高层叠;新卡与置顶用。 */
export function topZ(doc: Pick<CanvasDocument, 'cards'>): number {
  return doc.cards.reduce((max, card) => Math.max(max, card.z), 0);
}

/**
 * 新卡的默认位置:接在现有内容的右侧,与最上面一张卡对齐。
 *
 * agent 省略 x/y 时不能落到 (0,0) 压住已有卡片(既有实现也会把重叠的新节点向右顺延)。
 * @param doc - 当前文档。
 * @param size - 新卡尺寸。
 * @returns 画布坐标。
 */
export function nextCardPosition(
  doc: Pick<CanvasDocument, 'cards'>,
  size: { readonly w: number; readonly h: number },
): { readonly x: number; readonly y: number } {
  if (doc.cards.length === 0) return { x: 0, y: 0 };
  let right = -Infinity;
  let top = Infinity;
  for (const card of doc.cards) {
    right = Math.max(right, card.x + card.w);
    top = Math.min(top, card.y);
  }
  return {
    x: Math.round((Number.isFinite(right) ? right : 0) + 80),
    y: Math.round(Number.isFinite(top) ? top : 0),
  };
}

/** 一张卡的边界。 */
export function cardBounds(card: Pick<CanvasCard, 'x' | 'y' | 'w' | 'h'>): {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
} {
  return { left: card.x, top: card.y, right: card.x + card.w, bottom: card.y + card.h };
}

/** 某张卡关联的连线(两个方向都算)。 */
export function edgesOfCard(doc: Pick<CanvasDocument, 'edges'>, cardId: string): readonly CanvasEdge[] {
  return doc.edges.filter((edge) => edge.from === cardId || edge.to === cardId);
}

/** 空文档(新建或读取失败时的默认形状)**不**用于「读不到就当空」——只给 create。 */
export function emptyCanvasDocument(input: {
  readonly name: string;
  readonly now: number;
  readonly revision?: number;
}): CanvasDocument {
  return {
    version: CANVAS_DOC_VERSION,
    name: canvasNameOf(input.name),
    createdAt: input.now,
    updatedAt: input.now,
    revision: input.revision ?? 1,
    snap: { enabled: true, size: CANVAS_DEFAULT_SNAP },
    view: { x: 0, y: 0, zoom: 1 },
    cards: [],
    edges: [],
  };
}

/** 归一化的结果。`repaired` 列出被就地修掉的东西(用于告警,不阻塞读取)。 */
export interface NormalizedDocument {
  readonly document: CanvasDocument;
  readonly repaired: readonly string[];
}

/**
 * 把磁盘/请求里的任意值归一成一份文档。
 *
 * 缺失的可选块(snap / view / config)补默认值;越界的坐标与尺寸夹到允许范围(记一条
 * `repaired`);形状错误(版本不认、卡片 id 重复、线指向不存在的卡)直接抛 —— 那属于
 * 「这份文件不是我们的」,静默修补会把损坏藏起来。
 * @param value - 任意输入。
 * @param options - `now` 用于补时间戳。
 * @returns 归一后的文档与修补记录。
 * @throws {CanvasShapeError} 形状不认时。
 */
export function normalizeDocument(
  value: unknown,
  options: { readonly now?: number } = {},
): NormalizedDocument {
  if (!isPlainObject(value)) throw new CanvasShapeError('bad-args', '画布文档必须是对象');
  if (value['version'] !== CANVAS_DOC_VERSION) {
    throw new CanvasShapeError('bad-args', `不认识的画布文档版本:${String(value['version'])}`);
  }
  const repaired: string[] = [];
  const now = options.now ?? Date.now();
  const name = canvasNameOf(value['name']);
  const createdAt = value['createdAt'] === undefined ? now : integerOf(value['createdAt'], 'createdAt', 0, Number.MAX_SAFE_INTEGER);
  const updatedAt = value['updatedAt'] === undefined ? now : integerOf(value['updatedAt'], 'updatedAt', 0, Number.MAX_SAFE_INTEGER);
  const revision = value['revision'] === undefined ? 0 : integerOf(value['revision'], 'revision', 0, Number.MAX_SAFE_INTEGER);

  const snapRaw = value['snap'];
  const snap: CanvasSnap = isPlainObject(snapRaw)
    ? {
      enabled: snapRaw['enabled'] === undefined ? true : snapRaw['enabled'] === true,
      size: snapRaw['size'] === undefined
        ? CANVAS_DEFAULT_SNAP
        : integerOf(snapRaw['size'], 'snap.size', CANVAS_MIN_SNAP, CANVAS_MAX_SNAP),
    }
    : { enabled: true, size: CANVAS_DEFAULT_SNAP };

  const viewRaw = value['view'];
  const view: CanvasView = isPlainObject(viewRaw)
    ? {
      x: viewRaw['x'] === undefined ? 0 : finiteOf(viewRaw['x'], 'view.x', -CANVAS_COORD_LIMIT, CANVAS_COORD_LIMIT),
      y: viewRaw['y'] === undefined ? 0 : finiteOf(viewRaw['y'], 'view.y', -CANVAS_COORD_LIMIT, CANVAS_COORD_LIMIT),
      zoom: viewRaw['zoom'] === undefined ? 1 : finiteOf(viewRaw['zoom'], 'view.zoom', CANVAS_MIN_ZOOM, CANVAS_MAX_ZOOM),
    }
    : { x: 0, y: 0, zoom: 1 };

  const cardsRaw = value['cards'];
  if (cardsRaw !== undefined && !Array.isArray(cardsRaw)) {
    throw new CanvasShapeError('bad-args', 'cards 必须是数组');
  }
  const cards: CanvasCard[] = [];
  const seenCardIds = new Set<string>();
  for (const [index, raw] of (cardsRaw ?? []).entries()) {
    if (!isPlainObject(raw)) throw new CanvasShapeError('bad-args', `cards[${index}] 不是对象`);
    const id = cardIdOf(raw['id']);
    if (seenCardIds.has(id)) throw new CanvasShapeError('bad-args', `卡片 id 重复:${id}`);
    seenCardIds.add(id);
    const type = cardTypeIdOf(raw['type']);
    const meta = cardTypeMetaOf(type);
    const size = sizeOf(type, raw['w'], raw['h']);
    const x = raw['x'] === undefined ? 0 : finiteOf(raw['x'], `cards[${index}].x`, -CANVAS_COORD_LIMIT, CANVAS_COORD_LIMIT);
    const y = raw['y'] === undefined ? 0 : finiteOf(raw['y'], `cards[${index}].y`, -CANVAS_COORD_LIMIT, CANVAS_COORD_LIMIT);
    if (raw['w'] !== undefined && Number(raw['w']) < meta.minW) repaired.push(`${id}: 宽度小于最小尺寸,已放大`);
    if (raw['h'] !== undefined && Number(raw['h']) < meta.minH) repaired.push(`${id}: 高度小于最小尺寸,已放大`);
    cards.push({
      id,
      type,
      ...(optionalTextOf(raw['title'], `cards[${index}].title`, CANVAS_MAX_TITLE) === undefined
        ? {}
        : { title: optionalTextOf(raw['title'], `cards[${index}].title`, CANVAS_MAX_TITLE) }),
      x,
      y,
      ...size,
      z: raw['z'] === undefined ? index + 1 : integerOf(raw['z'], `cards[${index}].z`, 1, 1_000_000),
      enabled: raw['enabled'] !== false,
      ...(raw['subscription'] === undefined ? {} : { subscription: normalizeSubscription(raw['subscription'], `cards[${index}].subscription`) }),
      config: configOf(raw['config'], `cards[${index}].config`),
    });
  }
  if (cards.length > CANVAS_MAX_CARDS) {
    throw new CanvasShapeError('too-large', `卡片超过上限(${CANVAS_MAX_CARDS})`);
  }

  const edgesRaw = value['edges'];
  if (edgesRaw !== undefined && !Array.isArray(edgesRaw)) {
    throw new CanvasShapeError('bad-args', 'edges 必须是数组');
  }
  const edges: CanvasEdge[] = [];
  const seenEdgeIds = new Set<string>();
  const seenPairs = new Set<string>();
  for (const [index, raw] of (edgesRaw ?? []).entries()) {
    if (!isPlainObject(raw)) throw new CanvasShapeError('bad-args', `edges[${index}] 不是对象`);
    const id = edgeIdOf(raw['id']);
    if (seenEdgeIds.has(id)) throw new CanvasShapeError('bad-args', `连线 id 重复:${id}`);
    seenEdgeIds.add(id);
    const from = cardIdOf(raw['from']);
    const to = cardIdOf(raw['to']);
    if (!seenCardIds.has(from) || !seenCardIds.has(to)) {
      throw new CanvasShapeError('bad-args', `edges[${index}] 指向不存在的卡片`);
    }
    if (from === to) throw new CanvasShapeError('bad-args', `edges[${index}] 不能连到自己`);
    const pair = `${from}->${to}`;
    if (seenPairs.has(pair)) {
      repaired.push(`${id}: 与已有连线重复,已丢弃`);
      continue;
    }
    seenPairs.add(pair);
    edges.push({
      id,
      from,
      to,
      fromSide: sideOf(raw['fromSide'], `edges[${index}].fromSide`, 'right'),
      toSide: sideOf(raw['toSide'], `edges[${index}].toSide`, 'left'),
      ...(optionalTextOf(raw['label'], `edges[${index}].label`, CANVAS_MAX_TITLE) === undefined
        ? {}
        : { label: optionalTextOf(raw['label'], `edges[${index}].label`, CANVAS_MAX_TITLE) }),
    });
  }
  if (edges.length > CANVAS_MAX_EDGES) {
    throw new CanvasShapeError('too-large', `连线超过上限(${CANVAS_MAX_EDGES})`);
  }

  const document: CanvasDocument = {
    version: CANVAS_DOC_VERSION,
    name,
    createdAt,
    updatedAt,
    revision,
    snap,
    view,
    cards,
    edges,
  };
  if (new TextEncoder().encode(JSON.stringify(document)).length > CANVAS_MAX_DOC_BYTES) {
    throw new CanvasShapeError('too-large', '画布文档超过大小上限');
  }
  return { document, repaired };
}

/** 一次卡片修改的参数。 */
export interface AddCardInput {
  readonly id?: string;
  readonly type: string;
  readonly title?: string;
  readonly x?: number;
  readonly y?: number;
  readonly w?: number;
  readonly h?: number;
  readonly z?: number;
  readonly enabled?: boolean;
  readonly subscription?: CanvasSubscription;
  readonly config?: Readonly<Record<string, unknown>>;
}

/** 加一张卡。返回新文档与真正落下的 id。 */
export function addCard(
  doc: CanvasDocument,
  input: AddCardInput,
): { readonly document: CanvasDocument; readonly card: CanvasCard } {
  if (doc.cards.length >= CANVAS_MAX_CARDS) {
    throw new CanvasShapeError('too-large', `卡片数量已达上限(${CANVAS_MAX_CARDS})`);
  }
  const type = cardTypeIdOf(input.type);
  const size = sizeOf(type, input.w, input.h);
  const id = input.id === undefined ? nextCardId(doc) : cardIdOf(input.id);
  if (doc.cards.some((card) => card.id === id)) {
    throw new CanvasShapeError('bad-args', `卡片 id 已存在:${id}`);
  }
  const position = input.x === undefined && input.y === undefined
    ? nextCardPosition(doc, size)
    : { x: input.x ?? 0, y: input.y ?? 0 };
  const card: CanvasCard = {
    id,
    type,
    ...(optionalTextOf(input.title, '卡片标题', CANVAS_MAX_TITLE) === undefined
      ? {}
      : { title: optionalTextOf(input.title, '卡片标题', CANVAS_MAX_TITLE) }),
    x: finiteOf(position.x, '卡片 x', -CANVAS_COORD_LIMIT, CANVAS_COORD_LIMIT),
    y: finiteOf(position.y, '卡片 y', -CANVAS_COORD_LIMIT, CANVAS_COORD_LIMIT),
    ...size,
    z: input.z === undefined ? topZ(doc) + 1 : integerOf(input.z, '卡片 z', 1, 1_000_000),
    enabled: input.enabled !== false,
    ...(input.subscription === undefined ? {} : { subscription: normalizeSubscription(input.subscription) }),
    config: configOf(input.config, '卡片配置'),
  };
  return { document: { ...doc, cards: [...doc.cards, card] }, card };
}

/** 删卡;连带删掉与它相连的线。 */
export function removeCard(
  doc: CanvasDocument,
  cardId: string,
): { readonly document: CanvasDocument; readonly removedEdges: readonly string[] } {
  const id = cardIdOf(cardId);
  if (!doc.cards.some((card) => card.id === id)) {
    throw new CanvasShapeError('bad-args', `没有这张卡:${id}`);
  }
  const removedEdges = doc.edges.filter((edge) => edge.from === id || edge.to === id).map((edge) => edge.id);
  return {
    document: {
      ...doc,
      cards: doc.cards.filter((card) => card.id !== id),
      edges: doc.edges.filter((edge) => edge.from !== id && edge.to !== id),
    },
    removedEdges,
  };
}

/** 挪一张卡(只改 x/y)。 */
export function moveCard(doc: CanvasDocument, cardId: string, x: unknown, y: unknown): CanvasDocument {
  return patchCard(doc, cardId, {
    x: finiteOf(x, '卡片 x', -CANVAS_COORD_LIMIT, CANVAS_COORD_LIMIT),
    y: finiteOf(y, '卡片 y', -CANVAS_COORD_LIMIT, CANVAS_COORD_LIMIT),
  });
}

/** 改尺寸;小于该类型最小尺寸时夹到最小值。 */
export function resizeCard(doc: CanvasDocument, cardId: string, w: unknown, h: unknown): CanvasDocument {
  const card = cardOf(doc, cardId);
  const meta = cardTypeMetaOf(card.type);
  return patchCard(doc, card.id, {
    w: Math.max(meta.minW, finiteOf(w, '卡片宽度', meta.minW, CANVAS_MAX_CARD_W)),
    h: Math.max(meta.minH, finiteOf(h, '卡片高度', meta.minH, CANVAS_MAX_CARD_H)),
  });
}

/** 一张卡的补丁。 */
export interface CardPatch {
  readonly title?: string | null;
  readonly x?: number;
  readonly y?: number;
  readonly w?: number;
  readonly h?: number;
  readonly z?: number;
  readonly enabled?: boolean;
  readonly subscription?: CanvasSubscription | null;
  readonly config?: Readonly<Record<string, unknown>>;
}

/** 按补丁改一张卡(不动 id/type)。 */
export function patchCard(doc: CanvasDocument, cardId: string, patch: CardPatch): CanvasDocument {
  const card = cardOf(doc, cardId);
  const next: CanvasCard = {
    ...card,
    ...(patch.title === undefined
      ? {}
      : patch.title === null
        ? { title: undefined }
        : { title: textOf(patch.title, '卡片标题', CANVAS_MAX_TITLE) }),
    ...(patch.x === undefined ? {} : { x: finiteOf(patch.x, '卡片 x', -CANVAS_COORD_LIMIT, CANVAS_COORD_LIMIT) }),
    ...(patch.y === undefined ? {} : { y: finiteOf(patch.y, '卡片 y', -CANVAS_COORD_LIMIT, CANVAS_COORD_LIMIT) }),
    ...(patch.w === undefined ? {} : { w: finiteOf(patch.w, '卡片宽度', cardTypeMetaOf(card.type).minW, CANVAS_MAX_CARD_W) }),
    ...(patch.h === undefined ? {} : { h: finiteOf(patch.h, '卡片高度', cardTypeMetaOf(card.type).minH, CANVAS_MAX_CARD_H) }),
    ...(patch.z === undefined ? {} : { z: integerOf(patch.z, '卡片 z', 1, 1_000_000) }),
    ...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
    ...(patch.subscription === undefined
      ? {}
      : patch.subscription === null
        ? { subscription: undefined }
        : { subscription: normalizeSubscription(patch.subscription) }),
    ...(patch.config === undefined ? {} : { config: configOf(patch.config, '卡片配置') }),
  };
  return { ...doc, cards: doc.cards.map((one) => (one.id === card.id ? next : one)) };
}

/** 改订阅;`null` 表示这张卡不再订阅。 */
export function setSubscription(
  doc: CanvasDocument,
  cardId: string,
  subscription: CanvasSubscription | null,
): CanvasDocument {
  return patchCard(doc, cardId, { subscription });
}

/** 连一条线。 */
export function connectCards(
  doc: CanvasDocument,
  input: {
    readonly from: string;
    readonly to: string;
    readonly fromSide?: CanvasSide;
    readonly toSide?: CanvasSide;
    readonly label?: string;
  },
): { readonly document: CanvasDocument; readonly edge: CanvasEdge } {
  if (doc.edges.length >= CANVAS_MAX_EDGES) {
    throw new CanvasShapeError('too-large', `连线数量已达上限(${CANVAS_MAX_EDGES})`);
  }
  const from = cardIdOf(input.from);
  const to = cardIdOf(input.to);
  cardOf(doc, from);
  cardOf(doc, to);
  if (from === to) throw new CanvasShapeError('bad-args', '不能把一张卡连到它自己');
  if (doc.edges.some((edge) => edge.from === from && edge.to === to)) {
    throw new CanvasShapeError('bad-args', '这两张卡之间已经有一条同向连线了');
  }
  const edge: CanvasEdge = {
    id: nextEdgeId(doc),
    from,
    to,
    fromSide: sideOf(input.fromSide, 'fromSide', 'right'),
    toSide: sideOf(input.toSide, 'toSide', 'left'),
    ...(optionalTextOf(input.label, '连线标签', CANVAS_MAX_TITLE) === undefined
      ? {}
      : { label: optionalTextOf(input.label, '连线标签', CANVAS_MAX_TITLE) }),
  };
  return { document: { ...doc, edges: [...doc.edges, edge] }, edge };
}

/** 断一条线。 */
export function disconnectCards(doc: CanvasDocument, edgeId: string): CanvasDocument {
  const id = edgeIdOf(edgeId);
  if (!doc.edges.some((edge) => edge.id === id)) {
    throw new CanvasShapeError('bad-args', `没有这条连线:${id}`);
  }
  return { ...doc, edges: doc.edges.filter((edge) => edge.id !== id) };
}

/** 改名(只改文档里的显示名;目录 slug 不变)。 */
export function renameCanvas(doc: CanvasDocument, name: unknown): CanvasDocument {
  return { ...doc, name: canvasNameOf(name) };
}

/** 改吸附设置。 */
export function setSnap(doc: CanvasDocument, input: { readonly enabled?: boolean; readonly size?: number }): CanvasDocument {
  return {
    ...doc,
    snap: {
      enabled: input.enabled ?? doc.snap.enabled,
      size: input.size === undefined
        ? doc.snap.size
        : integerOf(input.size, 'snap.size', CANVAS_MIN_SNAP, CANVAS_MAX_SNAP),
    },
  };
}

/** 改视图(pan/zoom)。 */
export function setView(doc: CanvasDocument, input: { readonly x?: number; readonly y?: number; readonly zoom?: number }): CanvasDocument {
  return {
    ...doc,
    view: {
      x: input.x === undefined ? doc.view.x : finiteOf(input.x, 'view.x', -CANVAS_COORD_LIMIT, CANVAS_COORD_LIMIT),
      y: input.y === undefined ? doc.view.y : finiteOf(input.y, 'view.y', -CANVAS_COORD_LIMIT, CANVAS_COORD_LIMIT),
      zoom: input.zoom === undefined
        ? doc.view.zoom
        : finiteOf(input.zoom, 'view.zoom', CANVAS_MIN_ZOOM, CANVAS_MAX_ZOOM),
    },
  };
}

/** 取一张卡;没有时抛 `bad-args`。 */
export function cardOf(doc: CanvasDocument, cardId: string): CanvasCard {
  const id = cardIdOf(cardId);
  const card = doc.cards.find((one) => one.id === id);
  if (card === undefined) throw new CanvasShapeError('bad-args', `没有这张卡:${id}`);
  return card;
}

/** 画布摘要。 */
export function summaryOf(slug: string, doc: CanvasDocument): CanvasSummary {
  return {
    slug,
    name: doc.name,
    cards: doc.cards.length,
    edges: doc.edges.length,
    updatedAt: doc.updatedAt,
    revision: doc.revision,
  };
}

/** 目录名/URL 段的合法形态(与图库同一条)。 */
export const CANVAS_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** 这些名字留给目录/索引,不能分配给画布。 */
export const CANVAS_RESERVED_SLUGS: readonly string[] = ['index', 'active', 'health', 'trash'];

/** 把任意文本归一成 slug 候选。 */
export function slugifyCanvas(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .replace(/-+$/, '')
    .slice(0, 64)
    .replace(/-+$/, '');
}

/** 能不能直接当 slug 用。 */
export function isCanvasSlug(value: unknown): value is string {
  return typeof value === 'string'
    && CANVAS_SLUG_PATTERN.test(value)
    && !value.endsWith('-')
    && !CANVAS_RESERVED_SLUGS.includes(value);
}

/** 在已占用集合里挑一个空闲 slug。 */
export function uniqueCanvasSlug(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const seed = base === '' ? 'canvas' : base;
  let candidate = seed;
  let index = 2;
  while (used.has(candidate) || !isCanvasSlug(candidate)) {
    const suffix = `-${index}`;
    candidate = `${seed.slice(0, 64 - suffix.length)}${suffix}`;
    index += 1;
  }
  return candidate;
}
