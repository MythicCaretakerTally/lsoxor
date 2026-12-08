// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 发现页布局的**控制面读取**与唯一写路径。
 *
 * 读只走核心的 dataset store:`dsh-invest-home:layout` 是宿主的 `control` dataset,
 * 订阅一建立就推首帧,之后每次写/注册都会推。所以页面**不** GET `/layout`、不轮询、
 * 不自己缓存 —— store 已经有 refcount、宽限与旧值,再加一套读取会让「等推送」与
 * 「自己拉一次」分叉,前端轮询迟早以第二种形态长回来。
 *
 * 一个例外必须补:store 有 1s 宽限,宽限内重新订阅**不会重放**上一帧(句柄还在,
 * 只挂新消费者)。所以订阅后先用 `peek` 补一次 store 里的旧值,再等首帧 —— 否则
 * 切走再切回发现 tab 会停在「正在同步」直到有人动布局。
 *
 * 写只有一次 `PUT /dsh-invest-home/layout`。布局是活偏好:写成功的快照由控制 dataset
 * 推回,这里把响应也收进本地状态,只是为了让「保存」在推回之前就有可渲染的结果。
 *
 * @module dsh-invest-home/client/discover/use-layout
 */

import { useEffect, useMemo, useState } from 'react';
import type { InvestDataApi } from 'dsh-invest/client/service';
import type { HomeLayoutPatch, HomeLayoutSnapshot } from '../../host/registry.ts';
import type { HomeBoard } from '../../shared/boards.ts';
import { DEFAULT_HOME_BOARD } from '../../shared/boards.ts';

/** 布局控制 dataset 的 id(宿主 `createLayoutDataset` 注册的那一条)。 */
export const LAYOUT_DATASET_ID = 'dsh-invest-home:layout';

/** 排序/启停/跨度的写入口(宿主 routes.ts 的 `PUT /layout`)。 */
export const LAYOUT_ROUTE = '/dsh-invest-home/layout';

/** 恢复默认布局(宿主 routes.ts 的 `POST /reset`,与 `/layout/reset` 同一处理)。 */
export const RESET_ROUTE = '/dsh-invest-home/reset';

/** 读一次布局(宿主 routes.ts 的 `GET /layout`);推送丢帧时用它兜底。 */
export const LAYOUT_READ_ROUTE = '/dsh-invest-home/layout';

/** 发现面布局的三种数据态(与仓库其它展示面同一套取值)。 */
export type HomeLayoutStatus = 'loading' | 'ready' | 'unavailable';

/** 一帧布局状态。`snapshot` 为 `undefined` 表示还没有收到首帧。 */
export interface HomeLayoutState {
  readonly snapshot: HomeLayoutSnapshot | undefined;
  readonly status: HomeLayoutStatus;
}

/** 保存失败的结构化原因;`revision` 只在 409 时有。 */
export type HomeLayoutErrorCode =
  | 'stale-revision'
  | 'bad-args'
  | 'storage-unavailable'
  | 'network'
  | 'bad-response'
  | 'unknown';

/** 保存布局失败。界面按 `code` 分支,`message` 已经是可以直接给人看的句子。 */
export class HomeLayoutError extends Error {
  readonly code: HomeLayoutErrorCode;
  readonly revision?: number;

  /**
   * @param code - 结构化原因。
   * @param message - 可读句子。
   * @param revision - 宿主的当前 revision(仅 409)。
   */
  constructor(code: HomeLayoutErrorCode, message: string, revision?: number) {
    super(message);
    this.name = 'HomeLayoutError';
    this.code = code;
    if (revision !== undefined) this.revision = revision;
  }
}

/** 把未知值收窄成普通对象(数组不算)。 */
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/**
 * 校验一份布局快照。
 *
 * 帧载荷来自 wire,坏形状不能进渲染:校验不过就按「没收到布局」处理(保留上一帧),
 * 而不是把 `undefined.cards` 留到卡片容器里再炸。
 * @param value - wire 载荷。
 * @returns 合法快照;形状不认识时为 undefined。
 */
export function snapshotOf(value: unknown): HomeLayoutSnapshot | undefined {
  const record = asRecord(value);
  if (record === null) return undefined;
  const revision = record['revision'];
  if (typeof revision !== 'number' || !Number.isFinite(revision) || revision < 0) return undefined;
  const status = record['status'];
  if (status !== 'ready' && status !== 'unavailable') return undefined;
  if (!Array.isArray(record['cards']) || !Array.isArray(record['catalog'])) return undefined;
  // 行与视图的形状由宿主保证;这里只做信封校验,不深拷(帧是只读视图)。
  return value as HomeLayoutSnapshot;
}

/**
 * 读一次 HTTP 响应的 JSON 体。
 * @param response - fetch 响应。
 * @returns 解析出的对象;读不出来时为 undefined。
 */
async function payloadOf(response: Response): Promise<Record<string, unknown> | undefined> {
  try {
    return asRecord(await response.json()) ?? undefined;
  } catch {
    return undefined;
  }
}

/** 把失败响应折成可读错误(409/400/503 是宿主写路径的三种结论)。 */
function saveErrorOf(status: number, payload: Record<string, unknown> | undefined): HomeLayoutError {
  const code = typeof payload?.['code'] === 'string' ? payload['code'] : '';
  const rawRevision = payload?.['revision'];
  const revision = typeof rawRevision === 'number' && Number.isFinite(rawRevision) ? rawRevision : undefined;
  if (status === 409 || code === 'stale-revision') {
    return new HomeLayoutError(
      'stale-revision',
      `布局已被别处修改${revision === undefined ? '' : `(revision ${revision})`},请稍后重试`,
      revision,
    );
  }
  if (status === 400 || code === 'bad-args') {
    return new HomeLayoutError('bad-args', '布局参数不合法,这次保存没有生效');
  }
  if (status === 503 || code === 'storage-unavailable') {
    return new HomeLayoutError('storage-unavailable', '布局存储暂时不可用,请稍后重试');
  }
  return new HomeLayoutError('unknown', `保存布局失败(HTTP ${status})`);
}

/**
 * 发一次布局写请求,把 409/400/503 折成 {@link HomeLayoutError}。
 * @param method - `PUT`(改布局)或 `POST`(恢复默认)。
 * @param url - 路由。
 * @param body - 请求体(只有给出的字段进 wire)。
 * @returns 写成功后的快照。
 */
async function writeLayout(
  method: 'PUT' | 'POST',
  url: string,
  body: Record<string, unknown>,
): Promise<HomeLayoutSnapshot> {
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (error) {
    throw new HomeLayoutError('network', `保存布局失败:${error instanceof Error ? error.message : String(error)}`);
  }
  const payload = await payloadOf(response);
  if (!response.ok) throw saveErrorOf(response.status, payload);
  const snapshot = snapshotOf(payload?.['data']);
  if (snapshot === undefined) {
    throw new HomeLayoutError('bad-response', '布局服务返回了无法识别的快照');
  }
  return snapshot;
}

/**
 * 用一次请求响应读布局。
 *
 * 控制 dataset 只推变更:订阅建立时那一帧丢了,界面就会永远停在「正在同步布局」。
 * 推送之外留这条兜底 —— 与 `PUT /layout` 同一个服务、同一份快照。
 * @param board - 哪一个面。
 * @returns 快照;网络或形状不对时 undefined。
 */
export async function readHomeLayout(board: HomeBoard = DEFAULT_HOME_BOARD): Promise<HomeLayoutSnapshot | undefined> {
  try {
    const response = await fetch(`${LAYOUT_READ_ROUTE}?board=${board}`);
    if (!response.ok) return undefined;
    const payload = await payloadOf(response);
    return snapshotOf(payload?.['data']);
  } catch {
    return undefined;
  }
}

/**
 * 保存一次布局:一次 `PUT`,把宿主的 409/400/503 折成 {@link HomeLayoutError}。
 * @param patch - 要写的补丁(只有给出的字段进 wire)。
 * @returns 写成功后的快照。
 */
export async function saveHomeLayout(patch: HomeLayoutPatch): Promise<HomeLayoutSnapshot> {
  const body: Record<string, unknown> = {};
  if (patch.board !== undefined) body['board'] = patch.board;
  if (patch.baseRevision !== undefined) body['baseRevision'] = patch.baseRevision;
  if (patch.order !== undefined) body['order'] = patch.order;
  if (patch.cards !== undefined) body['cards'] = patch.cards;
  return writeLayout('PUT', LAYOUT_ROUTE, body);
}

/**
 * 恢复默认布局:一次 `POST /reset`(体内只有可选的 `baseRevision`)。
 * @param baseRevision - 读到的 revision;给出时过期仍然是 `stale-revision`。
 * @returns 写成功后的默认快照。
 */
export async function resetHomeLayout(
  baseRevision?: number,
  board: HomeBoard = DEFAULT_HOME_BOARD,
): Promise<HomeLayoutSnapshot> {
  return writeLayout('POST', RESET_ROUTE, {
    board,
    ...(baseRevision === undefined ? {} : { baseRevision }),
  });
}

/** 一份布局控制面:状态 + 订阅 + 写。 */
export interface LayoutFeed {
  getState(): HomeLayoutState;
  /**
   * 订阅布局变化。第一个订阅者建立 dataset 订阅,最后一个离开时拆掉 ——
   * 没有人看布局时不该为它占一条 WS 订阅。
   */
  subscribe(listener: () => void): () => void;
  save(patch: HomeLayoutPatch): Promise<HomeLayoutSnapshot>;
  reset(baseRevision?: number): Promise<HomeLayoutSnapshot>;
}

/** 两份状态是否同一个值(保留引用,`useState` 才不会每帧重画)。 */
function sameState(left: HomeLayoutState, right: HomeLayoutState): boolean {
  return left.snapshot === right.snapshot && left.status === right.status;
}

/**
 * 造一份布局控制面(页面级共享源)。
 *
 * 首帧与之后的变更都来自同一条 dataset 订阅;`save` 成功后把响应快照收进状态,
 * 让「保存」在推送回来之前就能画出新布局。
 * @param data - 浏览器数据面。
 * @returns 控制面。
 */
export function createLayoutFeed(data: InvestDataApi, board: HomeBoard = DEFAULT_HOME_BOARD): LayoutFeed {
  let state: HomeLayoutState = { snapshot: undefined, status: 'loading' };
  const listeners = new Set<() => void>();
  let off: (() => void) | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  /** 首帧兜底:推送只推变更,丢一帧就得靠一次请求响应把状态救回来。 */
  let readFallback: ReturnType<typeof setTimeout> | undefined;
  let received = 0;
  let failures = 0;

  const publish = (next: HomeLayoutState): void => {
    if (sameState(state, next)) return;
    state = next;
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        /* 一个订阅者抛错不该让其余订阅者错过新布局 */
      }
    }
  };

  /** store 里最后那一帧(1s TTL);宽限内重新订阅时宿主不会再推它。 */
  const peekedSnapshot = (): HomeLayoutSnapshot | undefined => {
    try {
      const event = data.peek(LAYOUT_DATASET_ID, { board });
      return event === undefined ? undefined : snapshotOf(event.data);
    } catch {
      return undefined;
    }
  };

  /** 订阅失败(WS 刚重连、store 还没就绪)按退避重试,不让一次瞬时错误永久停在不可用。 */
  const scheduleRetry = (): void => {
    // 面板一直挂着就继续退避重试:页内数据账本会随宿主重载整个换掉(旧 store
    // 直接报 `已卸载`),放弃得太早会永久停在「布局同步不可用」。
    if (retryTimer !== undefined || failures >= 20) return;
    failures += 1;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      start();
    }, Math.min(3_000, 300 * failures));
  };

  const clearReadFallback = (): void => {
    if (readFallback === undefined) return;
    clearTimeout(readFallback);
    readFallback = undefined;
  };

  const start = (): void => {
    if (off !== undefined) return;
    const seen = received;
    try {
      off = data.subscribe(LAYOUT_DATASET_ID, { board }, (event) => {
        received += 1;
        clearReadFallback();
        const snapshot = snapshotOf(event?.data);
        if (snapshot === undefined) {
          // 形状不认识的一帧:保留上一帧、说不可用,并等下一帧或一次重试。
          publish({ snapshot: state.snapshot, status: 'unavailable' });
          scheduleRetry();
          return;
        }
        failures = 0;
        publish({ snapshot, status: snapshot.status });
      }, (error?: unknown) => {
        console.warn(`[dsh-invest-home] 布局订阅出错:${error instanceof Error ? error.message : String(error)}`);
        publish({ snapshot: state.snapshot, status: 'unavailable' });
        // 拆掉这条订阅再排一次重试:重连后的 store 可能已经换了上下文。
        off?.();
        off = undefined;
        scheduleRetry();
      }, (status: 'live' | 'retrying' | 'down') => {
        /*
         * 宿主重载会把整个页内数据账本换掉,旧句柄从此不再有帧(不是「上游慢」)。
         * 只认 `down`:重新订阅一次就会挂到新 store 上;`live` 时什么都不做,
         * 否则状态回调会把一条正常的订阅反复拆了重建。
         */
        if (status !== 'down') return;
        off?.();
        off = undefined;
        scheduleRetry();
      });
    } catch (error) {
      // 订阅被数据面当场拒绝(旧 store / 参数不合法的替代实现):按不可用处理,
      // 不让异常穿出 effect;退避后再试,瞬时失败不该让页面一直停在占位。
      console.warn(`[dsh-invest-home] 布局订阅被拒绝:${error instanceof Error ? error.message : String(error)}`);
      publish({ snapshot: state.snapshot, status: 'unavailable' });
      scheduleRetry();
      return;
    }
    // 先补 store 的旧值(见文件头的宽限说明),它比「等下一帧」早一拍。
    const cached = peekedSnapshot();
    if (cached !== undefined) publish({ snapshot: cached, status: cached.status });
    /*
     * 1.5 秒内一帧都没来:补一次请求响应读。不拆订阅 —— 推送到了照样覆盖。
     */
    clearReadFallback();
    readFallback = setTimeout(() => {
      readFallback = undefined;
      if (off === undefined || received !== seen) return;
      void readHomeLayout(board).then((snapshot) => {
        if (snapshot === undefined || off === undefined) return;
        failures = 0;
        publish({ snapshot, status: snapshot.status });
      });
    }, 1_500);
    /*
     * 「连接还没 live」不是一次失败:停在 loading 由界面说「正在同步布局」,只有
     * 明确的订阅错误才翻成 unavailable。把两者混在一起,冷启动时会先闪一句
     * 错误的「布局不可用」,再被首帧纠正。
     */
  };

  const stop = (): void => {
    clearReadFallback();
    off?.();
    off = undefined;
    if (retryTimer !== undefined) {
      clearTimeout(retryTimer);
      retryTimer = undefined;
    }
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      start();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) stop();
      };
    },
    async save(patch) {
      const snapshot = await saveHomeLayout({ ...patch, board });
      publish({ snapshot, status: snapshot.status });
      return snapshot;
    },
    async reset(baseRevision) {
      const snapshot = await resetHomeLayout(baseRevision, board);
      publish({ snapshot, status: snapshot.status });
      return snapshot;
    },
  };
}

/** 发现面布局的读取面:快照 + 状态 + 写。 */
export interface HomeLayoutController extends HomeLayoutState {
  save(patch: HomeLayoutPatch): Promise<HomeLayoutSnapshot>;
  reset(baseRevision?: number): Promise<HomeLayoutSnapshot>;
}

/**
 * 订阅发现页布局。
 *
 * 只在发现 tab 活跃时订阅(`active` 为假时连一条订阅都不开);回到活跃时重新订阅,
 * 控制 dataset 会再推一份当前快照,所以不需要自己补读。
 * @param options - 数据面与活跃标记。
 * @returns 快照、状态与写入口。
 */
export function useHomeLayout(options: {
  readonly data: InvestDataApi;
  readonly board?: HomeBoard;
  readonly active: boolean;
}): HomeLayoutController {
  const { data, active } = options;
  const board = options.board ?? DEFAULT_HOME_BOARD;
  const feed = useMemo(() => createLayoutFeed(data, board), [data, board]);
  const [state, setState] = useState<HomeLayoutState>(() => feed.getState());

  useEffect(() => {
    const next = feed.getState();
    setState((current) => (sameState(current, next) ? current : next));
    if (!active) return undefined;
    return feed.subscribe(() => {
      const latest = feed.getState();
      setState((current) => (sameState(current, latest) ? current : latest));
    });
  }, [feed, active]);

  return { snapshot: state.snapshot, status: state.status, save: feed.save, reset: feed.reset };
}

/**
 * 给 `ctx.investHome.subscribeLayout` / `saveLayout` 用的共享源。
 *
 * 数据面要到 `ctx.inject(['invest'])` 才可能到位,所以先造一个空壳、稍后 `attach`。
 * `attach` 之前来的订阅会被缓存,接上数据面后立刻补订阅(否则「先 provide 服务、
 * 后注入 invest」这段窗口里的订阅者会永远收不到帧);没有数据面时 `save` 仍走一次
 * PUT(写路径不依赖 WS)。
 */
export interface LayoutHub {
  attach(data: InvestDataApi | undefined): void;
  /** 订阅**任一**面的布局变化(服务面的旧口径:调用方不区分板面)。 */
  subscribe(listener: () => void): () => void;
  save(patch: HomeLayoutPatch): Promise<HomeLayoutSnapshot>;
}

/** 一个已登记到 hub 的订阅;`off` 只有数据面接上之后才有值。 */
interface HubSubscriber {
  readonly listener: () => void;
  off: (() => void) | undefined;
  active: boolean;
}

/**
 * 造一个可稍后接上数据面的布局共享源。
 * @returns 共享源。
 */
export function createLayoutHub(): LayoutHub {
  const feeds = new Map<HomeBoard, LayoutFeed>();
  const subscribers = new Set<HubSubscriber>();

  return {
    attach(data) {
      if (feeds.size > 0 || data === undefined) return;
      for (const board of ['discover'] as const) {
        feeds.set(board, createLayoutFeed(data, board));
      }
      // 先把 attach 之前就来的订阅补上:它们不该因为提供顺序而永远收不到帧。
      for (const subscriber of [...subscribers]) {
        if (!subscriber.active || subscriber.off !== undefined) continue;
        const offs = [...feeds.values()].map((feed) => feed.subscribe(subscriber.listener));
        subscriber.off = () => { for (const off of offs) off(); };
      }
    },
    subscribe(listener) {
      const subscriber: HubSubscriber = { listener, off: undefined, active: true };
      subscribers.add(subscriber);
      if (feeds.size > 0) {
        const offs = [...feeds.values()].map((feed) => feed.subscribe(listener));
        subscriber.off = () => { for (const off of offs) off(); };
      }
      return () => {
        if (!subscriber.active) return;
        subscriber.active = false;
        subscribers.delete(subscriber);
        subscriber.off?.();
        subscriber.off = undefined;
      };
    },
    save: (patch) => {
      const board = patch.board ?? DEFAULT_HOME_BOARD;
      return feeds.get(board)?.save(patch) ?? saveHomeLayout({ ...patch, board });
    },
  };
}

/**
 * 形状再证 `ctx.invest.data`。
 *
 * 与其它可选服务同一条判据:核心老一点 / 精简装配时可能没有数据面,证不过就当没有,
 * 而不是让整页起不来。
 * @param value - `ctx.invest` 或它的子面。
 * @returns 合法数据面;形状不符时为 undefined。
 */
export function dataFaceOf(value: unknown): InvestDataApi | undefined {
  const face = asRecord(value);
  if (face === null) return undefined;
  if (typeof face['subscribe'] !== 'function') return undefined;
  if (typeof face['refresh'] !== 'function') return undefined;
  if (typeof face['peek'] !== 'function') return undefined;
  if (typeof face['status'] !== 'function') return undefined;
  return value as InvestDataApi;
}
