// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 通用注册表(双半共享)。
 *
 * 它只做四件事,但每一件都对应既有实现里的一次真实事故 —— 所以这个文件的作用
 * 是**把那三条纪律固化成一个不可能写错的原语**:
 *
 * 1. **同 id 重复注册必须抛**,不能静默覆盖。静默覆盖的表现是"两个插件都以为
 *    自己注册成功了",而只有先注册的那个会永远收不到通知(better-sidebar 的
 *    `registerTab` 抛 `already registered`,理由写在它的服务头注释里)。
 * 2. **disposer 必须做身份检查**:`items.get(id) !== item` 时不许删。
 *    否则 A 的 disposer 会删掉 B 后来注册的同 id 条目 —— 在 HMR 与"先卸载旧实例、
 *    再装载新实例"的时序里这是必然发生的(A 的清理晚于 B 的注册)。
 * 3. **通知要逐个 listener 隔离**。better-sidebar 的 `notify()` 注释记着一次事故:
 *    一个第三方插件读错字段抛错,异常沿 React 提交冒泡到 shell 根 boundary,
 *    **把整个侧栏换成了一条错误条**。注册表把订阅面开放给外部,所以一次坏订阅
 *    不能带走整棵树。
 *
 * @module dsh-invest/shared/registry
 */

import { describeError } from './errors.ts';

/** 任何带稳定 id 的注册项。 */
export interface Identified {
  /** 稳定 id。命名空间由注册方负责(见各处的 id 前缀约定)。 */
  readonly id: string;
}

/** 一个注册表。 */
export interface Registry<T extends Identified> {
  /**
   * 注册一项。
   * @param item - 注册项。
   * @returns 撤销函数;**幂等**,且只在"现在挂着的还是这一项"时才真的删。
   */
  register(item: T): () => void;
  /** 按 id 取。 */
  get(id: string): T | undefined;
  /** 全部项(注册顺序)。 */
  list(): readonly T[];
  /** 订阅变化(注册/注销都会通知)。 */
  subscribe(listener: () => void): () => void;
}

/**
 * 造一个注册表。
 * @typeParam T - 注册项类型。
 * @param what - 这个注册表的名字(用在错误消息里,所以写成人能读的:例如"provider")。
 * @param warn - 诊断出口。订阅者抛错时走它 —— **刻意不吞掉**,但也不许向上冒。
 * @returns 注册表。
 */
export function createRegistry<T extends Identified>(
  what: string,
  warn: (message: string) => void,
): Registry<T> {
  const items = new Map<string, T>();
  const listeners = new Set<() => void>();

  const notify = (): void => {
    // 先复制一份再遍历:listener 在通知过程中注销自己(极常见)不该让迭代跳过别人。
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        warn(`${what}: 订阅者抛错,已隔离(${describeError(error)})`);
      }
    }
  };

  return {
    register(item) {
      if (items.has(item.id)) {
        throw new Error(`${what}: id '${item.id}' 已经注册过了`);
      }
      items.set(item.id, item);
      notify();
      return () => {
        if (items.get(item.id) !== item) return;
        items.delete(item.id);
        notify();
      };
    },
    get: (id) => items.get(id),
    list: () => [...items.values()],
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
