// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 策略列表与策略详情共用的表格工具条原语。
 *
 * 两处都用同一套「Filter / 日期范围 / 列设置 / 更多」的取值与弹层关闭约定:
 * 各写一份的话,同一个状态下两个页面会给出不同的下拉项,而弹层的键盘行为也会
 * 慢慢分叉。
 *
 * @module dsh-invest/client/components/table-kit
 */

import { useEffect } from 'react';
import type { ExecutorSessionStatus } from '../../shared/trading/index.ts';

/** 状态筛选项。 */
export const STATUSES: readonly ExecutorSessionStatus[] = ['created', 'running', 'stopped', 'failed'];

/** 日期范围选项(天;0 = 不限)。 */
export const RANGES = [
  { id: 'all', days: 0 },
  { id: '7d', days: 7 },
  { id: '30d', days: 30 },
] as const;

/** 日期范围 id。 */
export type RangeId = typeof RANGES[number]['id'];

/** 起始时间戳;0 表示不限。 */
export function rangeSince(range: RangeId, now = Date.now()): number {
  const days = RANGES.find((item) => item.id === range)?.days ?? 0;
  return days === 0 ? 0 : now - days * 24 * 60 * 60 * 1000;
}

/** CSV 字段转义:逗号、引号、换行都要包起来。 */
export function csvField(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/** 能装任何元素 ref 的结构类型(React 18 的 `useRef` 返回只读 current)。 */
export interface ElementRef {
  readonly current: HTMLElement | null;
}

/**
 * 弹层的关闭约定:Esc 关闭并把焦点还给触发器,外部 pointerdown 关闭。
 *
 * pointerdown 在捕获阶段**早于** click:不放行触发器自己的话,点「列设置」会先关
 * 再开,看起来像点不动;不放行弹层内部的话,菜单项会在 click 到达之前被卸载。
 */
export function useDismiss(
  open: boolean,
  panel: ElementRef,
  trigger: ElementRef,
  close: (returnFocus: boolean) => void,
): void {
  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (panel.current?.contains(target) === true) return;
      if (trigger.current?.contains(target) === true) return;
      close(false);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close(true);
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, panel, trigger, close]);
}
