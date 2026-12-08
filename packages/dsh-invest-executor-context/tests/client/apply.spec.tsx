// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半入口:两个页签的注册、语言切换重注册、二次挂载与清理。
 */

import { executorSessionTabs, executorTradeSections } from 'dsh-invest-executor-ui';
import { describe, expect, it } from 'vitest';
import { apply } from '../../src/client/index.tsx';
import { ACTIONS_TAB_ID, TAB_ID } from '../../src/client/constants.ts';
import type { ClientCtx, LocaleFace } from '../../src/client/types.ts';
import { makeLocaleFace } from './helpers.tsx';

/** 一个够真的宿主替身。 */
function makeCtx(options: { readonly locale?: LocaleFace } = {}) {
  const cleanups: Array<() => void> = [];
  const ctx: ClientCtx = {
    effect(fn) {
      const off = fn();
      if (typeof off === 'function') cleanups.push(off);
    },
    inject(deps, fn) {
      if (!deps.includes('locale') || options.locale === undefined) return undefined;
      const off = fn({ get: (name) => name === 'locale' ? options.locale : undefined });
      if (typeof off === 'function') cleanups.push(off);
      return { dispose: () => off?.() };
    },
  };
  return {
    ctx,
    dispose(): void {
      while (cleanups.length > 0) cleanups.pop()?.();
    },
  };
}

function tab(id: string = ACTIONS_TAB_ID) {
  return executorSessionTabs().find((entry) => entry.id === id);
}

function section(id: string = TAB_ID) {
  return executorTradeSections().find((entry) => entry.id === id);
}

describe('上下文插件入口', () => {
  it('只注册一个页签 + 一个交易详情区块与样式;卸载后都撤掉', () => {
    for (const element of document.querySelectorAll('[data-dsh-invest-executor-context]')) element.remove();
    const host = makeCtx();
    apply(host.ctx);
    expect(tab()).toBeDefined();
    expect(tab()?.order).toBe(17);
    // 没有语言面时回退英文(与核心 shared/locale 的缺省一致)。
    expect(tab()?.label).toBe('Context');
    expect(section()).toBeDefined();
    expect(section()?.order).toBe(15);
    expect(document.getElementById('dsh-invest-executor-context')).not.toBeNull();
    host.dispose();
    expect(tab()).toBeUndefined();
    expect(section()).toBeUndefined();
  });

  it('语言面到达后用宿主语言,切换时重注册页签标题但组件身份不变', async () => {
    const { face, setLocale } = makeLocaleFace();
    const host = makeCtx({ locale: face });
    apply(host.ctx);
    expect(tab()?.label).toBe('上下文');
    const actions = tab()?.component;
    const dynamics = section()?.component;
    setLocale('en');
    expect(tab()?.label).toBe('Context');
    expect(tab()?.component).toBe(actions);
    expect(section()?.component).toBe(dynamics);
    host.dispose();
    expect(tab()).toBeUndefined();
    expect(section()).toBeUndefined();
  });

  it('二次挂载不重复注册;先撤的那份不能删掉后来者', () => {
    const first = makeCtx();
    apply(first.ctx);
    const second = makeCtx();
    apply(second.ctx);
    expect(executorSessionTabs().filter((entry) => entry.id === ACTIONS_TAB_ID)).toHaveLength(1);
    expect(executorTradeSections().filter((entry) => entry.id === TAB_ID)).toHaveLength(1);
    second.dispose();
    expect(tab()).toBeDefined();
    expect(section()).toBeDefined();
    first.dispose();
    expect(tab()).toBeUndefined();
    expect(section()).toBeUndefined();
  });
});
