/**
 * `shell.overlay` 里的全屏详情浮层。
 *
 * 实例懒创建；创建后 View 常驻，关闭只加 `hidden`（CSS display:none），
 * Vela 与指标状态都保留。键盘层由 View 自己的 `useModalLayer` 负责。
 *
 * @module dsh-invest/client/instrument/overlay
 */

import { createElement, useSyncExternalStore, type ReactNode } from 'react';
import type { InstrumentDetailFace, InstrumentDetailSnapshot } from './types.ts';

const EMPTY: InstrumentDetailSnapshot | undefined = undefined;

/**
 * 浮层宿主。
 * @param props.face - 服务面。
 * @returns 浮层节点；还没有全局实例时为 null。
 */
export function InstrumentDetailOverlay({ face }: { readonly face: InstrumentDetailFace }): ReactNode {
  const snapshot = useSyncExternalStore(face.subscribe, () => face.getSnapshot() ?? EMPTY);
  const instance = face.global();
  if (instance === undefined) return null;
  return createElement('div', {
    className: 'dsh-invest-instrument-overlay',
    'data-testid': 'instrument-detail-overlay',
    hidden: snapshot?.visible !== true,
  }, createElement(instance.View));
}
