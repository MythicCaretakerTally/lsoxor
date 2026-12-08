// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 把 `ctx.invest.data` 的推送折成页面的数据态。
 *
 * 五条纪律（与首页卡片一致）：
 *
 * 1. **只订阅一次**：`data.subscribe` 返回的句柄在卸载时调用；`retry` 换一个
 *    nonce 重新订阅，而不是在旧句柄上反复 `refresh`（down 之后刷新不一定能复活）。
 * 2. **先吃快照**：先看 store 里这一帧（同一会话里另一张卡刚收到的），再看核心
 *    缓存（IndexedDB）里的上一份数据 —— 重开页面时**第一次渲染**就要有数据，不能
 *    先闪骨架。缓存帧标 `cached + stale`，第一帧推送到了就覆盖。
 * 3. **没有帧要说出来**：12s 没收到第一帧就转 error 并给 `retry`；订阅**不**拆，
 *    下一帧到达时自己恢复。
 * 4. **旧数据不抹掉**：已经有数据时断线/上游失败只把画面标旧（`stale`），
 *    不把「上次看到的值」换成一张错误卡；重试入口仍然在。
 * 5. **不自己轮询、不读 HTTP 取数**：数据只有推送。
 * 6. **不可见就退订**：分类页被留在树上但不在视野里时（壳给的 context 为 false），
 *    订阅拆掉、最后一帧留着；可见后重新订阅。隐藏页不跟着推帧重渲染。
 *
 * @module dsh-invest-market/client/use-dataset
 */

import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { InvestDataApi } from 'dsh-invest/client/service';
import { MarketVisibilityContext } from './visibility.ts';

/** 第一帧的等待上限。 */
export const FIRST_FRAME_TIMEOUT_MS = 12_000;
/** 未配置不是永久终态：隔一会儿重新订阅，用户补完 Key 后无需手动刷新。 */
const UNCONFIGURED_RETRY_MS = 5_000;

/** 每个数据态都带重试入口：有旧数据时也能重订阅，不必等下一次断线。 */
interface Retryable {
  /** 重新订阅这条 dataset（保留当前画面，直到新帧到达）。 */
  readonly retry: () => void;
}

/** 历史被摘到核心 IndexedDB 后的补写/补读适配器（trends 用它）。 */
export interface DatasetHistory {
  /** 落快照前摘掉历史数组。 */
  strip(data: unknown): unknown;
  /** 从历史库补回数组。 */
  hydrate(data: unknown): Promise<unknown>;
  /** 新帧到达时写历史库。 */
  write(data: unknown): void;
}

/** 一条 dataset 的视图状态。 */
export type DatasetState<T> =
  | ({ readonly status: 'loading' } & Retryable)
  | ({
    readonly status: 'ready';
    readonly value: T;
    readonly asOf: number;
    /** 上游这次没刷新成功 / 已断线：画面保留，但这份值不再是「刚取到的」。 */
    readonly stale: boolean;
    /** 这一帧来自缓存（上次打开时看到的），还没被本次的推送覆盖。 */
    readonly cached: boolean;
    /**
     * 实际供数的 dataset id。只有**场景**帧才有（核心在场景路径上填 `source`）；
     * dataset 帧没有这个字段。详情页用它标「官方口径」这类徽标。
     */
    readonly source?: string;
  } & Retryable)
  | ({ readonly status: 'empty' } & Retryable)
  | ({ readonly status: 'unconfigured' } & Retryable)
  | ({
    readonly status: 'error';
    readonly code: string;
    readonly message: string;
  } & Retryable);

/** 内部状态：`retry` 每次渲染现绑，不参与对象比较。 */
type WithoutRetry<T> = T extends unknown ? Omit<T, 'retry'> : never;
type InnerState<T> = WithoutRetry<DatasetState<T>>;

/** 一帧推送（与核心 `DatasetEvent` 结构相同，不 import 值）。 */
interface Frame {
  readonly data: unknown;
  readonly asOf: number;
  readonly stale?: true;
  /** 场景路径上由核心填的实际供数源（dataset id）。 */
  readonly source?: string;
}

/** 把一帧折成 ready/empty。 */
function frameState<T>(frame: Frame, cached: boolean): InnerState<T> {
  if (frame.data === null || frame.data === undefined) return { status: 'empty' };
  const asOf = typeof frame.asOf === 'number' && Number.isFinite(frame.asOf) ? frame.asOf : Date.now();
  return {
    status: 'ready',
    value: frame.data as T,
    asOf,
    stale: frame.stale === true,
    cached,
    ...(typeof frame.source === 'string' && frame.source !== '' ? { source: frame.source } : {}),
  };
}

/** 失败态；返回具体成员，调用方才能读 `code`/`message`。 */
type FailureState =
  | { readonly status: 'error'; readonly code: string; readonly message: string }
  | { readonly status: 'unconfigured' };

/** 把任意失败折成 code/message。 */
function errorState(error: unknown): FailureState {
  if (typeof error === 'object' && error !== null) {
    const record = error as Readonly<Record<string, unknown>>;
    const code = typeof record['code'] === 'string' && record['code'] !== '' ? record['code'] : 'unknown';
    if (code === 'unconfigured') return { status: 'unconfigured' };
    const message = typeof record['message'] === 'string' && record['message'] !== ''
      ? record['message']
      : code;
    return { status: 'error', code, message };
  }
  if (typeof error === 'string' && error !== '') return { status: 'error', code: 'unknown', message: error };
  return { status: 'error', code: 'unknown', message: String(error) };
}

/** 稳定的参数键：键序无关；只用于决定要不要重订阅。 */
function paramsKey(params: Readonly<Record<string, unknown>> | undefined): string {
  if (params === undefined) return '{}';
  const keys = Object.keys(params).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${JSON.stringify(params[key] ?? null)}`).join(',')}}`;
}

/**
 * 立刻可渲染的种子：store 里的上一帧（会话内最新，或刚 hydrate 进来的持久帧）。
 * @param data - 浏览器数据面。
 * @param id - dataset id 或场景 id。
 * @param params - 参数。
 * @param scene - id 是场景时走 `data.scene` 的旧值。
 * @returns 可直接画的数据态；没有旧数据时 undefined。
 */
function seedOf<T>(
  data: InvestDataApi,
  id: string,
  params: Readonly<Record<string, unknown>> | undefined,
  scene: boolean,
): InnerState<T> | undefined {
  try {
    const event = scene ? data.scene.peek(id, params ?? {}) : data.peek(id, params ?? {});
    if (event !== undefined) {
      return frameState<T>({
        data: event.data,
        asOf: event.asOf,
        ...(event.stale === true ? { stale: true as const } : {}),
      }, true);
    }
  } catch {
    /* peek 是缓存读；失败只当没有旧数据 */
  }
  return undefined;
}

/**
 * 订阅一条 dataset。
 * @param data - 浏览器数据面。
 * @param id - `<plugin>:<local>` 的 dataset id。
 * @param params - 参数；缺省 `{}`。
 * @param nonce - 外部刷新信号；变化时重新订阅。
 * @param options - `enabled: false` 时**不订阅、不读旧数据**（模块被设置隐藏）；
 *   `visible: false` 时暂停订阅但保留画面（分类页不可见）；`scene: true` 表示
 *   id 是场景，走 `data.scene`。
 * @returns 数据态 + `retry`。
 */
export function useDataset<T>(
  data: InvestDataApi,
  id: string,
  params?: Readonly<Record<string, unknown>>,
  nonce = 0,
  options: {
    readonly enabled?: boolean;
    readonly visible?: boolean;
    readonly scene?: boolean;
    /** 历史被摘到 IndexedDB 的 dataset（trends）用它补读/补写。 */
    readonly history?: DatasetHistory;
  } = {},
): DatasetState<T> {
  const enabled = options.enabled !== false;
  const scene = options.scene === true;
  const contextVisible = useContext(MarketVisibilityContext);
  // 壳把不可见的分类页留在树上：退订，否则隐藏页会一直跟着推帧重渲染。
  const live = options.visible !== false && contextVisible;
  const key = paramsKey(params);
  const identity = `${scene ? 'scene' : 'dataset'}\u0000${id}\u0000${key}`;
  const loadingState: InnerState<T> = { status: 'loading' };
  const [state, setState] = useState<InnerState<T>>(() =>
    enabled ? seedOf<T>(data, id, params, scene) ?? loadingState : loadingState);
  /** 回调里要判断「现在到底有没有数据」，不能读渲染期闭包里的旧 state。 */
  const stateRef = useRef(state);
  /*
   * dataset id / 参数换了就是另一份数据。详情 tab 的多来源回退会换 id；如果
   * 不在这里重置，上一份数据的 error/ready 会先多活一帧，让回退逻辑误判。
   */
  const [renderedIdentity, setRenderedIdentity] = useState(identity);
  if (renderedIdentity !== identity) {
    setRenderedIdentity(identity);
    const next = enabled ? seedOf<T>(data, id, params, scene) ?? loadingState : loadingState;
    stateRef.current = next;
    setState(next);
  }
  const [generation, setGeneration] = useState(0);

  /*
   * 缓存帧可能已经把历史数组摘掉了（points/spark）。等历史库补回来后再替换；
   * 只对 `cached: true` 的帧做一次，新推来的帧永远优先。
   */
  const hydratedRef = useRef<unknown>(undefined);
  useEffect(() => {
    const history = options.history;
    if (history === undefined || state.status !== 'ready') return;
    // 插件缓存帧（cached）与核心快照的回放帧（stale）都可能被摘过历史数组。
    if (!state.cached && !state.stale) return;
    const value = state.value;
    if (hydratedRef.current === value) return;
    hydratedRef.current = value;
    /*
     * 不按 state 变化取消：seed 与缓存补读会各给一帧同样的 value 引用，取消一次
     * 就会让另一帧误以为「已经补过」。用 functional update 挡住已被新帧覆盖的画面。
     */
    void history.hydrate(value).then((hydrated) => {
      if (hydrated === value) return;
      hydratedRef.current = hydrated;
      setState((current) => current.status === 'ready' && current.value === value
        ? { ...current, value: hydrated as T }
        : current);
    }).catch(() => { /* 补不到就少一段分时 */ });
  }, [state, options.history]);

  const retry = useCallback(() => {
    setGeneration((one) => one + 1);
  }, []);

  useEffect(() => {
    // 模块被设置隐藏：不订阅、不读缓存、不种种子。
    if (!enabled) {
      stateRef.current = loadingState;
      setState(loadingState);
      return () => {};
    }
    // 分类页不可见：只退订，留住最后一帧；可见时下面会重新走一遍种子与订阅。
    if (!live) return () => {};
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const clearRetry = (): void => {
      if (retryTimer === undefined) return;
      clearTimeout(retryTimer);
      retryTimer = undefined;
    };
    const scheduleUnconfiguredRetry = (): void => {
      if (retryTimer !== undefined) return;
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        if (closed || stateRef.current.status !== 'unconfigured') return;
        setGeneration((one) => one + 1);
      }, UNCONFIGURED_RETRY_MS);
    };

    const settle = (next: InnerState<T>): void => {
      if (closed) return;
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      stateRef.current = next;
      setState(next);
    };

    /** 历史数组写历史库；标量数据由核心缓存自己落盘。 */
    const remember = (data: unknown): void => {
      options.history?.write(data);
    };

    // 先吃 store/缓存里已有的那一帧；没有才进入 loading。
    const seeded = seedOf<T>(data, id, params, scene);
    if (seeded !== undefined) {
      // 已经在画的帧（或刚 hydrate 的帧）不比这一份旧，别用同一帧把它重置回去。
      if (stateRef.current.status !== 'ready' && stateRef.current.status !== 'empty') settle(seeded);
    } else if (stateRef.current.status !== 'ready') {
      // 已经有画面（从不可见恢复、或点了重试）时不退回骨架：等下一帧覆盖。
      stateRef.current = { status: 'loading' };
      setState({ status: 'loading' });
      timer = setTimeout(() => {
        timer = undefined;
        // 订阅不拆：下一帧到达时 onData 会覆盖这个 error。
        if (stateRef.current.status !== 'loading') return;
        const next = errorState({ code: 'timeout', message: 'dataset 在 12s 内没有发出第一帧' });
        settle(next);
      }, FIRST_FRAME_TIMEOUT_MS);
    }

    // IndexedDB 的整表读是异步的；只补还停在 loading/error 的分区，
    // 已经在画的实时帧优先，绝不用更旧的数据覆盖。
    if (seeded === undefined && typeof data.ready === 'function') {
      void data.ready().then(() => {
        if (closed) return;
        if (stateRef.current.status !== 'loading' && stateRef.current.status !== 'error') return;
        const hit = seedOf<T>(data, id, params, scene);
        if (hit !== undefined) settle(hit);
      });
    }

    // 缓存里可能躺着上一次的 unconfigured；配置可能已经补上，照常定时重订阅。
    if (stateRef.current.status === 'unconfigured') scheduleUnconfiguredRetry();

    const face = scene ? data.scene : data;
    const off = face.subscribe(
      id,
      params ?? {},
      (frame) => {
        clearRetry();
        const next = frameState<T>(frame, false);
        settle(next);
        if (next.status === 'ready') {
          remember(next.value);
        }
      },
      (error) => {
        if (closed) return;
        // 已经有数据：保留画面，只把这份值标旧（断线不该把「上次看到的值」换成错误卡）。
        const prev = stateRef.current;
        const failure = errorState(error);
        // 配置缺失是「这张卡现在不该出现」，不是「上游暂时坏了」：即使有旧数据也
        // 直接切到 unconfigured，由卡片默认隐藏；补完 Key 后下一帧会恢复。
        if (failure.status === 'unconfigured') {
          settle(failure);
          scheduleUnconfiguredRetry();
          return;
        }
        if (prev.status === 'ready') {
          if (!prev.stale) settle({ ...prev, stale: true });
          return;
        }
        clearRetry();
        settle(failure);
      },
      (status) => {
        if (closed) return;
        if (status === 'down' || status === 'retrying') {
          const prev = stateRef.current;
          if (prev.status === 'ready') {
            if (!prev.stale) settle({ ...prev, stale: true });
            return;
          }
          // 一次都还没收到就断了：这才是实际的失败，要给出可重试的说明。
          if (status === 'down' && prev.status === 'loading') {
            const failure = errorState({ code: 'down', message: 'dataset 订阅已断开' });
            settle(failure);
          }
        }
      },
    );

    return () => {
      closed = true;
      clearRetry();
      if (timer !== undefined) clearTimeout(timer);
      off();
    };
    // `key` 覆盖 params 的内容；params 对象本身不参与依赖，避免每次渲染重订阅。
  }, [data, identity, nonce, generation, retry, enabled, scene, live]);

  // `retry` 每次渲染都是同一个 callback；把它挂到每个状态上，分区就能在任何
  // 非实时态（cached / stale）给出重试入口，error 态只是其中之一。
  return useMemo(() => ({ ...state, retry }), [state, retry]);
}

/**
 * 这张卡是否只因为「所有候选都没配置」而该默认隐藏。
 * @param state - dataset 状态。
 * @returns unconfigured 时为 true。
 */
export function hiddenByConfiguration(state: DatasetState<unknown>): boolean {
  return state.status === 'unconfigured'
    || (state.status === 'error' && state.code === 'not-covered');
}
