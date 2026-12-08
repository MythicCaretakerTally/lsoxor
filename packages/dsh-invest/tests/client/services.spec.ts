// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主服务面的读取与再证,以及二次挂载守卫。
 * @module tests/client/services
 */

import { describe, expect, test } from 'vitest';
import {
  asRecord,
  configFormsFaceOf,
  entrySeated,
  localeFaceOf,
  slotsOf,
  tabTypeSeated,
} from '../../src/client/services.ts';
import type { ClientCtx } from '../../src/client/types.ts';
import { createLocaleSource } from '../../src/client/locale-source.ts';
import { TestConfigForms, TestCtx, TestLocale, TestSlots } from './helpers/harness.ts';

/** 造一个只带 slots 的最小 ctx。 */
function ctxWith(slots: unknown): ClientCtx {
  return { effect() {}, slots } as unknown as ClientCtx;
}

describe('asRecord', () => {
  test('普通对象通过', () => {
    expect(asRecord({ a: 1 })).toEqual({ a: 1 });
  });

  test('数组、null、原始值都不算普通对象', () => {
    for (const value of [[], [1], null, undefined, 1, 'x', true, Symbol('s')]) {
      expect(asRecord(value)).toBeNull();
    }
  });
});

describe('entrySeated(二次挂载守卫)', () => {
  test('账本里坐着同 key 的条目时判为已挂载', () => {
    const slots = new TestSlots();
    slots.register({ name: 'sidebar.right.pane.tab', key: 'dsh-invest' }, () => null);
    expect(entrySeated(ctxWith(slots), 'sidebar.right.pane.tab', 'dsh-invest')).toBe(true);
  });

  test('列表席位用 id,同样命中', () => {
    const slots = new TestSlots();
    slots.register({ name: 'conversation.chat.assistant-actions', id: 'dsh-invest' }, () => null);
    expect(entrySeated(ctxWith(slots), 'conversation.chat.assistant-actions', 'dsh-invest')).toBe(true);
  });

  test('账本为空时判为未挂载', () => {
    expect(entrySeated(ctxWith(new TestSlots()), 'sidebar.right.pane.tab', 'dsh-invest')).toBe(false);
  });

  test('同席位上的别的 key 不算命中', () => {
    const slots = new TestSlots();
    slots.register({ name: 'sidebar.right.pane.tab', key: 'someone-else' }, () => null);
    expect(entrySeated(ctxWith(slots), 'sidebar.right.pane.tab', 'dsh-invest')).toBe(false);
  });

  test('失败开放:面缺失、形状不符、或抛错都判为未挂载(挂载继续)', () => {
    const noEntries = { inject: () => () => {}, register: () => () => {} };
    expect(entrySeated(ctxWith(noEntries), 'x', 'dsh-invest')).toBe(false);
    // entries 返回的不是数组。
    expect(entrySeated(ctxWith({ entries: () => 'nope' }), 'x', 'dsh-invest')).toBe(false);
    // entries 本身抛错。
    expect(entrySeated(ctxWith({
      entries() {
        throw new Error('hostile ledger');
      },
    }), 'x', 'dsh-invest')).toBe(false);
    // ctx.slots 整个缺失。
    expect(entrySeated({ effect() {} } as ClientCtx, 'x', 'dsh-invest')).toBe(false);
  });

  test('账本里的敌意条目被跳过,不影响后面的正常条目', () => {
    const slots = {
      entries: () => [null, 'string', 42, { options: null }, { options: { key: 'dsh-invest' } }],
    };
    expect(entrySeated(ctxWith(slots), 'x', 'dsh-invest')).toBe(true);
  });

  test('options 是数组时不算普通对象(不会被误判)', () => {
    const slots = { entries: () => [{ options: ['dsh-invest'] }] };
    expect(entrySeated(ctxWith(slots), 'x', 'dsh-invest')).toBe(false);
  });
});

describe('localeFaceOf', () => {
  test('形状完整时通过', () => {
    const face = new TestLocale();
    expect(localeFaceOf(face)).toBe(face);
  });

  test('任一面缺失就拒绝(半成品服务面不该被当成能力)', () => {
    for (const missing of ['register', 'bind', 'getSnapshot', 'subscribe']) {
      const face: Record<string, unknown> = {
        register: () => () => {},
        bind: () => () => '',
        getSnapshot: () => ({ active: 'en' }),
        subscribe: () => () => {},
      };
      delete face[missing];
      expect(localeFaceOf(face), missing).toBeUndefined();
    }
  });

  test('非对象一律拒绝', () => {
    for (const value of [undefined, null, 'locale', 7, []]) {
      expect(localeFaceOf(value)).toBeUndefined();
    }
  });
});

describe('configFormsFaceOf', () => {
  test('形状完整时通过', () => {
    const forms = new TestConfigForms();
    expect(configFormsFaceOf(forms)).toBe(forms);
  });

  test('缺 get 或 whileServed 就拒绝', () => {
    expect(configFormsFaceOf({ get: () => ({}) })).toBeUndefined();
    expect(configFormsFaceOf({ whileServed: () => () => {} })).toBeUndefined();
    expect(configFormsFaceOf(undefined)).toBeUndefined();
    expect(configFormsFaceOf(null)).toBeUndefined();
  });
});

describe('slotsOf', () => {
  test('形状完整时通过', () => {
    const slots = new TestSlots();
    expect(slotsOf(ctxWith(slots))).toBe(slots);
  });

  test('缺 inject 或 register 就拒绝', () => {
    expect(slotsOf(ctxWith({ inject: () => () => {} }))).toBeUndefined();
    expect(slotsOf(ctxWith({ register: () => () => {} }))).toBeUndefined();
    expect(slotsOf({ effect() {} } as ClientCtx)).toBeUndefined();
  });
});

describe('tabTypeSeated(tab 类型账本)', () => {
  test('在册的类型命中同 id', () => {
    const tabs = { register: () => () => {}, entries: () => [{ id: 'dsh-invest' }] };
    expect(tabTypeSeated(tabs as never, 'dsh-invest')).toBe(true);
  });

  test('只有别的类型时不算命中(同 kind 也不算 —— 那是另一条冲突)', () => {
    const tabs = { register: () => () => {}, entries: () => [{ id: 'someone-else' }] };
    expect(tabTypeSeated(tabs as never, 'dsh-invest')).toBe(false);
    expect(tabTypeSeated({ register: () => () => {} } as never, 'dsh-invest')).toBe(false);
  });

  test('失败开放:形状不符或抛错都判为不在册(于是注册继续,由调用处兜底)', () => {
    const throwing = {
      register: () => () => {},
      entries(): never {
        throw new Error('hostile registry');
      },
    };
    expect(tabTypeSeated(throwing as never, 'dsh-invest')).toBe(false);
    expect(tabTypeSeated({ register: () => () => {}, entries: () => 'nope' } as never, 'dsh-invest')).toBe(false);
    // 敌意条目被跳过,不影响后面的正常条目。
    expect(tabTypeSeated({
      register: () => () => {},
      entries: () => [null, 'x', 1, { id: 'dsh-invest' }],
    } as never, 'dsh-invest')).toBe(true);
  });
});

describe('locale-source', () => {
  test('set 同一个引用时不通知(避免自激重渲染)', () => {
    const source = createLocaleSource();
    let notifications = 0;
    source.subscribe(() => { notifications += 1; });
    const face = new TestLocale();
    source.set(face);
    expect(notifications).toBe(1);
    source.set(face);
    expect(notifications).toBe(1);
    source.set(undefined);
    expect(notifications).toBe(2);
  });

  test('未设置时快照是 undefined(界面据此走本地回退字典)', () => {
    expect(createLocaleSource().getSnapshot()).toBeUndefined();
  });
});

describe('替身本身符合 cordis 语义(测试基础设施的自检)', () => {
  test('provide 之后挂起的注入被重放', () => {
    const ctx = new TestCtx();
    const seen: unknown[] = [];
    ctx.inject(['late'], (injected) => { seen.push(injected.get('late')); });
    expect(seen).toHaveLength(0);
    expect(ctx.pendingCount()).toBe(1);
    ctx.provide('late', 'value');
    expect(seen).toEqual(['value']);
    expect(ctx.pendingCount()).toBe(0);
  });

  test('effect 的清理按 LIFO 执行', () => {
    const ctx = new TestCtx();
    const order: number[] = [];
    ctx.effect(() => () => { order.push(1); });
    ctx.effect(() => () => { order.push(2); });
    ctx.disposeAll();
    expect(order).toEqual([2, 1]);
  });

  test('重复注册同一命名空间的同一语言会抛错(与真实实现一致)', () => {
    const locale = new TestLocale();
    locale.register('ns', { en: { a: 'A' } });
    expect(() => locale.register('ns', { en: { a: 'A' } })).toThrow();
    // 不同语言可以补注册。
    expect(() => locale.register('ns', { zh: { a: '甲' } })).not.toThrow();
  });
});
