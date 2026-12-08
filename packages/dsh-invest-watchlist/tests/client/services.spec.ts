/**
 * 宿主服务形状再证：证不过就返回 undefined，绝不抛。
 */

import { describe, expect, it } from 'vitest';
import {
  asRecord,
  commandUiOf,
  commandsOf,
  configFormsFaceOf,
  investOf,
  localeFaceOf,
  notificationsOf,
  shortcutsOf,
  slotsOf,
} from '../../src/client/services.ts';

describe('asRecord', () => {
  it('普通对象才算,数组/null/原始值不算', () => {
    expect(asRecord({})).toEqual({});
    expect(asRecord([])).toBeNull();
    expect(asRecord(null)).toBeNull();
    expect(asRecord('x')).toBeNull();
  });
});

describe('slotsOf', () => {
  it('有 inject/register 才认', () => {
    expect(slotsOf({ effect() { /* noop */ }, slots: { inject() { return () => undefined; }, register() { return () => undefined; } } }))
      .toBeDefined();
    expect(slotsOf({ effect() { /* noop */ }, slots: { inject: 1, register() { return () => undefined; } } } as never)).toBeUndefined();
    expect(slotsOf({ effect() { /* noop */ } })).toBeUndefined();
  });
});

describe('各服务面', () => {
  it('commands / commandUi / shortcuts / notifications', () => {
    expect(commandsOf({ register() { return () => undefined; } })).toBeDefined();
    expect(commandsOf({})).toBeUndefined();
    expect(commandUiOf({ register() { return () => undefined; } })).toBeDefined();
    expect(commandUiOf({})).toBeUndefined();
    expect(shortcutsOf({ register() { return () => undefined; } })).toBeDefined();
    expect(shortcutsOf({})).toBeUndefined();
    expect(notificationsOf({ notify() { return undefined; } })).toBeDefined();
    expect(notificationsOf({})).toBeUndefined();
  });

  it('locale 四个方法都在才认', () => {
    const face = {
      register() { return () => undefined; },
      bind() { return () => ''; },
      getSnapshot() { return { active: 'en' }; },
      subscribe() { return () => undefined; },
    };
    expect(localeFaceOf(face)).toBeDefined();
    expect(localeFaceOf({ ...face, bind: 1 })).toBeUndefined();
    expect(localeFaceOf({ ...face, getSnapshot: 1 })).toBeUndefined();
    expect(localeFaceOf({ ...face, subscribe: 1 })).toBeUndefined();
    expect(localeFaceOf({ ...face, register: 1 })).toBeUndefined();
  });

  it('configForms 两个方法都在才认', () => {
    expect(configFormsFaceOf({ get() { return {}; }, whileServed() { return () => undefined; } })).toBeDefined();
    expect(configFormsFaceOf({ get() { return {}; } })).toBeUndefined();
  });

  it('invest 至少要有窗口/联动方法与 features 数组', () => {
    const face = {
      features: ['windowType'],
      registerWindowType() { return () => undefined; },
      openWindow() { return 'w'; },
      setActiveInstrument() { /* noop */ },
    };
    expect(investOf(face)).toBeDefined();
    expect(investOf({ ...face, features: 'x' })).toBeUndefined();
    expect(investOf({ ...face, openWindow: 1 })).toBeUndefined();
    expect(investOf({ ...face, setActiveInstrument: 1 })).toBeUndefined();
    expect(investOf({ ...face, registerWindowType: 1 })).toBeUndefined();
  });
});
