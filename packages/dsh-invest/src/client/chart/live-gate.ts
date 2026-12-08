// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 图表实时订阅的可见性闸门。
 *
 * 面板收起、页签切走、保活页被隐藏时,`document.visibilityState` 仍然是 `visible`
 * （右侧栏和聊天在同一个窗口里），所以「页面还在不在看」只能按元素判断。
 *
 * 不可见就退订，不在这里等宽限：宿主 broker 对最后一条订阅还有 30s 宽限与最后一帧
 * 重放（`host/mux/broker`），宽限内回来的重订不会重开上游。这一层只把元素可见性
 * 接到 provider 的订阅上。
 *
 * @module dsh-invest/client/chart/live-gate
 */

import type { DataProvider } from '@luxalgo/vela';
import type { PanelVisibility } from '../panel-visibility.ts';

/** 可见性面（对外只暴露「该不该订阅」与变化通知）。 */
export interface LiveGate {
  isVisible(): boolean;
  /** 订阅;回调立刻收到当前值（`PanelVisibility` 的语义）。 */
  subscribe(listener: (visible: boolean) => void): () => void;
  /** 撤掉观察;幂等。 */
  dispose(): void;
}

/**
 * 造一个闸门。
 * @param visibility - 元素可见性面;生命周期交给闸门。
 * @returns 闸门。
 */
export function createLiveGate(visibility: PanelVisibility): LiveGate {
  const listeners = new Set<(visible: boolean) => void>();
  let visible = visibility.isVisible();

  const offVisibility = visibility.subscribe((next) => {
    if (next === visible) return;
    visible = next;
    for (const listener of [...listeners]) {
      try {
        listener(next);
      } catch {
        // 一个订阅者抛错不该让其余的停在旧状态上。
      }
    }
  });

  return {
    isVisible: () => visible,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    dispose() {
      offVisibility();
      listeners.clear();
      visibility.dispose();
    },
  };
}

/**
 * 给一个 provider 的实时订阅套上闸门。
 *
 * 暂停 = 调 provider 自己的退订函数:轮询回退与 WS 订阅都收在那一层,这里不必
 * 区分它走的是哪条路。恢复 = 重新订阅一次。
 * @param provider - 原始 provider。
 * @param gate - 可见性闸门。
 * @returns 订阅受闸门控制的 provider;provider 没有 `subscribe` 时原样返回。
 */
export function gateProvider(provider: DataProvider, gate: LiveGate): DataProvider {
  const subscribe = provider.subscribe;
  if (subscribe === undefined) return provider;
  const gated = Object.create(provider) as DataProvider;
  gated.subscribe = (ticker, timeframe, onBar, opts) => {
    let inner: (() => void) | undefined;
    let opened = false;
    let stopped = false;
    const open = (): void => {
      if (stopped || opened) return;
      opened = true;
      inner = subscribe.call(provider, ticker, timeframe, (bar) => {
        if (!stopped) onBar(bar);
      }, opts);
    };
    const close = (): void => {
      if (!opened) return;
      opened = false;
      const off = inner;
      inner = undefined;
      off?.();
    };
    const offGate = gate.subscribe((visible) => {
      if (visible) open();
      else close();
    });
    if (gate.isVisible()) open();
    return () => {
      stopped = true;
      offGate();
      close();
    };
  };
  return gated;
}
