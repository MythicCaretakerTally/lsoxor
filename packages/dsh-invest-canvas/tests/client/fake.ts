// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 测试替身:席位账本、语言面、页面级数据面。
 *
 * 只实现测试真的用到的面 —— 少一个当场红,多一个就是没人核对的假契约。
 */

import { act } from 'react';
import type { SlotsLike } from '../../src/client/types.ts';
import type { LocaleFace } from '../../src/client/types.ts';
import type { CanvasCardDataPort, CanvasQuote } from '../../src/client/card-contract.ts';
import type { InvestDataFace } from '../../src/client/types.ts';
import { DICT_EN } from '../../src/client/i18nEn.ts';
import { DICT_ZH } from '../../src/client/i18nZh.ts';

export interface FakeRegistration {
  readonly spec: Record<string, unknown>;
  readonly component: unknown;
}

/** 一个足够真的席位账本。 */
export function fakeSlots(): SlotsLike & {
  readonly registrations: FakeRegistration[];
  /** 直接放入一条(模拟别的插件已经注册过)。 */
  seat(name: string, id: string, component: unknown, extra?: Record<string, unknown>): void;
} {
  const registrations: FakeRegistration[] = [];
  const listeners = new Map<string, Set<() => void>>();
  const notify = (name: string): void => {
    for (const listener of [...(listeners.get(name) ?? [])]) listener();
  };
  return {
    registrations,
    inject(_name: string, fn: () => (() => void) | void) {
      const off = fn();
      return () => { if (typeof off === 'function') off(); };
    },
    register(spec: Record<string, unknown>, component: unknown) {
      const entry: FakeRegistration = { spec, component };
      registrations.push(entry);
      notify(String(spec['name']));
      return () => {
        const at = registrations.indexOf(entry);
        if (at >= 0) registrations.splice(at, 1);
        notify(String(spec['name']));
      };
    },
    entries(name: string) {
      return registrations
        .filter((entry) => entry.spec['name'] === name)
        .map((entry) => ({ options: entry.spec, component: entry.component }));
    },
    subscribe(name: string, listener: () => void) {
      const set = listeners.get(name) ?? new Set();
      listeners.set(name, set);
      set.add(listener);
      return () => { set.delete(listener); };
    },
    seat(name, id, component, extra = {}) {
      this.register({ name, id, ...extra }, component);
    },
  };
}

/** 语言面:注册即成功,bind 返回 key 本身(界面文案由 fallback 字典兜底)。 */
export function fakeLocale(locale = 'zh'): LocaleFace {
  const dictionary: Record<string, string> = locale === 'zh' ? DICT_ZH : DICT_EN;
  return {
    register() { return () => undefined; },
    bind() { return (key: string) => dictionary[key] ?? key; },
    getSnapshot() { return { locale }; },
    subscribe() { return () => undefined; },
  };
}

/** 数据集端口:subscribe 立刻回一帧,quotes 立刻回一批。 */
export function fakeDataPort(input: {
  readonly value?: unknown;
  readonly quotes?: readonly CanvasQuote[];
  readonly fail?: { readonly code: string; readonly message: string };
}): CanvasCardDataPort & {
  readonly calls: {
    readonly subscribes: number;
    readonly quotes: number;
    readonly vias: Array<string | undefined>;
    readonly quoteTargets: Array<readonly { readonly venue: string; readonly ticker: string; readonly market?: string }[]>;
  };
} {
  const calls = {
    subscribes: 0,
    quotes: 0,
    vias: [] as Array<string | undefined>,
    quoteTargets: [] as Array<readonly { readonly venue: string; readonly ticker: string; readonly market?: string }[]>,
  };
  return {
    calls,
    subscribe(_id, _params, onData, onError, _onStatus, via) {
      calls.subscribes += 1;
      calls.vias.push(via);
      void Promise.resolve().then(() => {
        if (input.fail !== undefined) onError?.(input.fail.code, input.fail.message);
        else onData(input.value, { asOf: Date.now() });
      });
      return () => undefined;
    },
    refresh() { /* 测试里不重读 */ },
    quotes(targets, handlers) {
      calls.quotes += 1;
      calls.quoteTargets.push([...targets]);
      void Promise.resolve().then(() => handlers.onQuotes(input.quotes ?? []));
      return () => undefined;
    },
  };
}

/** 页面级 dataset 面:订阅立刻回一帧。 */
export function fakeInvestData(value: unknown): InvestDataFace {
  return {
    subscribe(_dataset, _params, onData) {
      void Promise.resolve().then(() => onData({ data: value, asOf: Date.now() }));
      return () => undefined;
    },
    refresh() { /* 测试里不重读 */ },
  };
}

/** 在 act 里推进微任务。 */
export async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

/** 造一个 fetch 替身。 */
export function fakeFetch(handler: (url: string, init?: RequestInit) => { readonly status?: number; readonly body: unknown } | Promise<{ readonly status?: number; readonly body: unknown }>): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const result = await handler(url, init);
    const status = result.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => result.body,
    } as Response;
  }) as typeof fetch;
}
