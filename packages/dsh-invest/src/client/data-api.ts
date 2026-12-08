// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器侧 dataset 数据面(`ctx.invest.data`)。
 *
 * 这一层**只有推送**:`subscribe` / `refresh` / `peek` / `status`,以及场景的
 * `scene.subscribe` / `refresh` / `peek`。刻意没有 `read`,
 * 与 [`dataset-store.ts`](./dataset-store.ts) 同一条理由 —— 一旦暴露一次性读取,
 * 卡片就会在「等推送」与「自己拉一次」之间分叉,前端轮询会以第二种形态长回来,
 * 随之而来的是第二套缓存与第二套重试。宿主侧的读路径(读缓存/单飞/轮询)只服务
 * WS Hub,不经过这里。
 *
 * 参数归一(R7):缺省 / `null` 与 `{}` 是同一份身份。store 自己也会归一,但入口
 * 先折成 `{}`,订阅帧与 key 才都认这一份。
 *
 * **账本按调用时解析,不在构造时烧死。** 面板组件(首页发现面的布局、卡片,provider
 * 注册进来的 tab)会比插件应用活得久:宿主重挂核心时,席位去重会让页面上那份组件
 * 留着,而它闭包里握着的是**上一轮**的数据面。若数据面还指着上一轮已 dispose 的
 * store,每次订阅都成了静默空操作 —— 界面只能等 12s 首帧超时,然后把「页面在重载」
 * 画成「数据源暂时不可用」。所以 store 是一个模块级槽位(与 `mux/port.ts` 的端口
 * 同一套 install/get),旧面板下一帧就自己接上新账本。
 *
 * @module dsh-invest/client/data-api
 */

import type { DatasetEvent } from '../shared/invest/dataset.ts';
import type { DataError } from '../shared/market/result.ts';
import type {
  DatasetDataHandler,
  DatasetErrorHandler,
  StreamStatus,
} from './stream-types.ts';
import type { DatasetStore } from './dataset-store.ts';

/**
 * 场景订阅面(`ctx.invest.data.scene`)。
 *
 * 场景是虚拟 dataset:与 dataset 共用同一条推送通道与同一份账本,但身份是场景 id
 * (允许多段,`home:ranking:<id>`、`bars:history:stock:cn`),也不查 provider 表。
 * 订阅方必须显式走这个面 —— 宿主要靠它区分两种 id,不按形状猜。
 */
export interface InvestSceneApi {
  /**
   * 订阅一个场景;返回退订(幂等)。
   * @param scene - 场景 id。
   * @param params - 参数;缺省 / null 与 `{}` 同一份身份。
   * @param onData - 每帧数据;`source` 是这次实际供数的 dataset id。
   * @param onError - 宿主拒绝这条订阅时调用。
   * @param onStatus - 这条订阅的状态变化;注册时立即回调一次。
   * @returns 退订函数。
   */
  subscribe(
    scene: string,
    params: unknown,
    onData: DatasetDataHandler,
    onError?: DatasetErrorHandler,
    onStatus?: (status: StreamStatus) => void,
  ): () => void;
  /** 让宿主重读一次这个场景;没有活跃订阅时什么也不做。 */
  refresh(scene: string, params?: unknown): void;
  /** 这个场景最后收到的一帧(`lastTtlMs` 内);没有则 undefined。 */
  peek(scene: string, params?: unknown): DatasetEvent | undefined;
}

/**
 * 页面级 dataset 订阅面。
 *
 * 形状不是 store 的别名:卡片只需要「订阅/刷新/旧值/页面状态」,
 * 可见性与 teardown 归装配方(`index.ts` 的 `apply`)。子插件拿到的是一个门面,
 * 而不是能停掉整页推送的账本。
 */
export interface InvestDataApi {
  /**
   * 订阅一份 dataset;返回退订(幂等)。
   * @param dataset - `<plugin>:<local>` 形状的 dataset id。
   * @param params - 参数;缺省 / null 与 `{}` 同一份身份。
   * @param onData - 每帧数据;`stale` 表示上游这次没刷新成功。
   * @param onError - 宿主拒绝这条订阅时调用。
   * @param onStatus - 这条 dataset 订阅的状态变化;注册时立即回调一次。
   * @returns 退订函数。
   */
  subscribe(
    dataset: string,
    params: unknown,
    onData: DatasetDataHandler,
    onError?: DatasetErrorHandler,
    onStatus?: (status: StreamStatus) => void,
  ): () => void;
  /** 让宿主重读一次这份 dataset;没有活跃订阅时什么也不做。 */
  refresh(dataset: string, params?: unknown): void;
  /** 这份身份最后收到的一帧(`lastTtlMs` 内);没有则 undefined。 */
  peek(dataset: string, params?: unknown): DatasetEvent | undefined;
  /**
   * 注册一份 dataset 的**快照转换**：落 localStorage 前摘掉/替换历史数组。
   *
   * 只影响快照，不改内存里的帧。子插件用它把 spark/trends 的持久副本收进
   * 历史库；老宿主没有这个方法时调用方按可选处理。
   */
  setSnapshotTransform?(dataset: string, transform: ((data: unknown) => unknown) | undefined): void;
  /** 页面/market 连接状态;dataset 订阅自己的状态在 `subscribe` 的 `onStatus` 上。 */
  status(): StreamStatus;
  /**
   * 缓存里的旧数据读进内存的那一次。
   *
   * 要吃上次页面留下的帧（首页卡片、行情分区），先等它；`peek` 不阻塞。
   * 没有页面账本或没有持久层时立即 resolve。旧宿主没有这个方法，调用方按「已就绪」处理。
   */
  ready?(): Promise<void>;
  /** 场景(虚拟 dataset)订阅面;dataset 与场景的身份、校验都分开。 */
  readonly scene: InvestSceneApi;
}

/** 当前正在服务的账本(模块级;上一轮的 store 被 dispose 后由这里换人)。 */
let installedStore: DatasetStore | undefined;

/**
 * 装上/卸下页面级账本;返回幂等撤销(只摘自己装的那一个)。
 *
 * 撤销按身份比对:新账本已装上时,上一轮的清理不会把它抹掉。
 * @param store - 账本;undefined 表示卸下。
 * @returns 撤销函数。
 */
export function installDatasetStore(store: DatasetStore | undefined): () => void {
  installedStore = store;
  return () => {
    if (installedStore === store) installedStore = undefined;
  };
}

/** 账本缺席时的那一条失败:可重试,且说的是页面状态而不是上游。 */
function noStoreError(dataset: string): DataError {
  return {
    code: 'upstream-error',
    message: `页面数据面还没就绪,${dataset} 暂时读不到(宿主正在重载,稍后重试)`,
    retryable: true,
  };
}

/**
 * 造数据面。
 *
 * `store` 只作为没有安装过账本时的回退(测试与非装配环境);装配路径走
 * `installDatasetStore`。
 * @param options - 回退账本与诊断出口。
 * @returns 数据面。
 */
export function createInvestDataApi(options: {
  readonly store?: DatasetStore;
  readonly warn?: (message: string) => void;
} = {}): InvestDataApi {
  const fallback = options.store;
  const storeOf = (): DatasetStore | undefined => installedStore ?? fallback;
  /**
   * R7:缺省 / `null` 与 `{}` 同一份身份。
   * @param params - 调用方给的参数。
   * @returns 可送进 store 的参数。
   */
  const paramsOf = (params: unknown): unknown => (params === undefined || params === null ? {} : params);

  /** 一条订阅的转交;没有账本时给一次可重试的失败,不静默等到首帧超时。 */
  const subscribeOf = (
    via: 'dataset' | 'scene',
    id: string,
    params: unknown,
    onData: DatasetDataHandler,
    onError: DatasetErrorHandler | undefined,
    onStatus: ((status: StreamStatus) => void) | undefined,
  ): (() => void) => {
    const store = storeOf();
    if (store === undefined) {
      options.warn?.(`${via === 'scene' ? '场景' : 'dataset'} '${id}' 订阅时页面数据面尚未就绪。`);
      onStatus?.('down');
      onError?.(noStoreError(id));
      return () => {};
    }
    return via === 'scene'
      ? store.subscribeScene(id, paramsOf(params), onData, onError, onStatus)
      : store.subscribe(id, paramsOf(params), onData, onError, onStatus);
  };

  return {
    subscribe: (dataset, params, onData, onError, onStatus) =>
      subscribeOf('dataset', dataset, params, onData, onError, onStatus),
    refresh: (dataset, params) => {
      storeOf()?.refresh(dataset, paramsOf(params));
    },
    peek: (dataset, params) => storeOf()?.peek(dataset, paramsOf(params)),
    setSnapshotTransform: (dataset, transform) => {
      storeOf()?.setSnapshotTransform?.(dataset, transform);
    },
    status: () => storeOf()?.status() ?? 'retrying',
    ready: () => storeOf()?.ready() ?? Promise.resolve(),
    scene: {
      subscribe: (scene, params, onData, onError, onStatus) =>
        subscribeOf('scene', scene, params, onData, onError, onStatus),
      refresh: (scene, params) => {
        storeOf()?.refreshScene(scene, paramsOf(params));
      },
      peek: (scene, params) => storeOf()?.peekScene(scene, paramsOf(params)),
    },
  };
}
