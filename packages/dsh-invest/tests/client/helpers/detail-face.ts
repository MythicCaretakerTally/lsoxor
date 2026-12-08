// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 服务面测试用的最小 detail face：不建实例、不取数。
 *
 * 让 workbench 服务的测试不用真的挂一套详情基建；需要真实 face 的测试
 * （global/overlay）自己构造。
 */

import { createSlotRegistry, createTemplateRegistry } from '../../../src/client/instrument/registry.ts';
import type { InstrumentDetailFace } from '../../../src/client/instrument/types.ts';

/**
 * 造一个空 face。
 * @returns 最小实现。
 */
export function fakeDetailFace(): InstrumentDetailFace {
  return {
    open: async () => ({ ok: false, code: 'ui-not-ready', message: 'test face' }),
    close: () => undefined,
    isOpen: () => false,
    getSnapshot: () => undefined,
    subscribe: () => () => undefined,
    create: () => { throw new Error('test face: create 不可用'); },
    templates: createTemplateRegistry({ warn: () => { /* 静音 */ }, features: [] }),
    slots: createSlotRegistry({ warn: () => { /* 静音 */ }, features: [] }),
    focused: () => undefined,
    global: () => undefined,
  };
}
