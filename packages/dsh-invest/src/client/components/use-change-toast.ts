// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 值变化时发一条通知(边沿触发),值没变就不发。
 *
 * 为什么需要它:实时断线、文档降级、市场变更未保存都是**状态**,不是事件 —— 每次
 * 渲染都发会把角落刷屏,而只在挂载时发一次又会漏掉后来才发生的。所以比较上一次的
 * 值与这一次的值:变了才发,首帧单独算。
 *
 * `build` 通常是内联箭头函数,每次渲染都是新的;去重靠值本身(比较用 Object.is),
 * 不靠回调身份。
 *
 * @module dsh-invest/client/components/use-change-toast
 */

import { useEffect, useRef } from 'react';

import { showToast, type ToastKind } from '../notifications.ts';

/** 一条由值变化触发的通知。 */
export interface ChangeToast {
  readonly title: string;
  readonly kind?: ToastKind;
  readonly duration?: number;
  readonly id?: string;
}

/**
 * @param value - 被观察的值(布尔、字符串键、对象都行;比较用 Object.is)。
 * @param build - 由「上一次的值」与「这一次的值」决定发什么;返回 undefined 表示不发。
 */
export function useChangeToast<T>(
  value: T,
  build: (previous: T | undefined, next: T) => ChangeToast | undefined,
): void {
  const previous = useRef<T | undefined>(undefined);
  const mounted = useRef(false);

  useEffect(() => {
    const first = !mounted.current;
    const before = previous.current;
    mounted.current = true;
    previous.current = value;
    if (!first && Object.is(before, value)) return;
    const request = build(first ? undefined : before, value);
    if (request !== undefined) showToast(request);
  }, [value, build]);
}
