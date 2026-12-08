// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 详情推送的客户端类型与 mux 端口。
 *
 * 首屏仍由 HTTP 读负责；后续快照走 `/dsh-invest/mux` 的 `detail-*` dataset（
 * 旧宿主回退 `detail` kind）。没有 mux 时返回一个永远断开的空实现，面板保留 HTTP 首屏。
 *
 * @module dsh-invest/client/detail-stream
 */

import type { DetailResponse, DetailSection } from '../shared/detail.ts';
import { muxDetailPort } from './mux/port.ts';

/** 一条订阅。 */
export interface DetailStreamQuery {
  readonly venue: string;
  readonly ticker: string;
  readonly assetClass?: string;
  readonly market?: string;
  readonly family?: string;
  readonly section: DetailSection;
  readonly locale: 'zh' | 'en';
}

/** 客户端推送面。 */
export interface DetailStream {
  subscribe(
    query: DetailStreamQuery,
    onSnapshot: (response: DetailResponse<unknown>) => void,
    onError?: (code: string, message: string) => void,
  ): () => void;
  onStatus(callback: (connected: boolean) => void): () => void;
  readonly connected: boolean;
  dispose(): void;
}

/** 没有 mux 时的空面：订阅立即成功、永远不来帧，状态恒为断开。 */
export function createNullDetailStream(): DetailStream {
  return {
    subscribe: () => () => {},
    onStatus(callback) {
      callback(false);
      return () => {};
    },
    connected: false,
    dispose() {},
  };
}

/**
 * 把一个「取当前 mux 详情端口」的解析器收成稳定门面。
 *
 * 门面在 apply 时创建、端口可能稍后才装上，所以订阅时必须动态解析，
 * 不能在构造时把 `undefined` 固化成空实现。
 */
function facadeOf(resolve: () => DetailStream | undefined): DetailStream {
  const subscriptions = new Set<() => void>();
  const statusOffs = new Set<() => void>();
  let disposed = false;

  return {
    subscribe(query, onSnapshot, onError) {
      if (disposed) return () => {};
      const port = resolve();
      if (port === undefined) return () => {};
      const off = port.subscribe(query, onSnapshot, onError);
      const stop = (): void => {
        if (!subscriptions.delete(stop)) return;
        off();
      };
      subscriptions.add(stop);
      return stop;
    },
    onStatus(callback) {
      if (disposed) {
        callback(false);
        return () => {};
      }
      const port = resolve();
      if (port === undefined) {
        callback(false);
        return () => {};
      }
      const off = port.onStatus(callback);
      const stop = (): void => {
        if (!statusOffs.delete(stop)) return;
        off();
      };
      statusOffs.add(stop);
      return stop;
    },
    get connected() {
      return disposed ? false : resolve()?.connected === true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const stop of [...subscriptions]) stop();
      for (const stop of [...statusOffs]) stop();
    },
  };
}

let shared: DetailStream | undefined;

/** 页面级详情面：动态解析 mux 端口；没有端口时只是不来帧。 */
export function sharedDetailStream(): DetailStream {
  if (shared === undefined) shared = facadeOf(() => muxDetailPort());
  return shared;
}

/** 丢掉单例；不处置 mux 连接本身。 */
export function resetSharedDetailStream(): void {
  shared?.dispose();
  shared = undefined;
}
