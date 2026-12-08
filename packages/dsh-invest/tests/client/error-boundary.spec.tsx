// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 错误边界:兜底界面与重试。
 * @module tests/client/error-boundary
 */

import { describe, expect, test, vi } from 'vitest';
import type { ReactElement } from 'react';
import { InvestErrorBoundary } from '../../src/client/components/error-boundary.tsx';
import { InvestTab } from '../../src/client/components/invest-tab.tsx';
import { createLocaleSource } from '../../src/client/locale-source.ts';
import { DICT_EN } from '../../src/client/i18n.ts';
import { flush, mount } from './helpers/kit.ts';

/** 正常子节点。 */
function Fine(): ReactElement {
  return <span data-testid="fine">ok</span>;
}

/** 会抛错的子节点;`armed` 为 false 时不再抛(模拟「重试后恢复正常」)。 */
let armed = true;
function Boom(): ReactElement {
  if (armed) throw new Error('boom from child');
  return <span data-testid="recovered">recovered</span>;
}

const t = (key: string): string => (DICT_EN as Record<string, string>)[key] ?? key;

describe('InvestErrorBoundary', () => {
  test('没有异常时原样渲染子树(不引入额外包装节点)', () => {
    const view = mount(
      <InvestErrorBoundary t={t}>
        <Fine />
      </InvestErrorBoundary>,
    );
    expect(view.query('[data-testid="fine"]')).not.toBeNull();
    expect(view.query('.dsh-invest-error')).toBeNull();
    view.unmount();
  });

  test('没有 children 时渲染为空,不抛错(边界不该自己成为故障源)', () => {
    const view = mount(<InvestErrorBoundary t={t} />);
    expect(view.text()).toBe('');
    view.unmount();
  });

  test('子树抛错时画出兜底界面,而不是空白', () => {
    // React 会把捕获到的错误再往 console.error 打一份;这里静音,免得把测试输出淹掉。
    const spy = vi.spyOn(console, 'error').mockImplementation(() => { /* 静音 */ });
    armed = true;
    const view = mount(
      <InvestErrorBoundary t={t}>
        <Boom />
      </InvestErrorBoundary>,
    );
    const alert = view.query('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(view.text()).toContain(DICT_EN['error.title']);
    expect(view.text()).toContain(DICT_EN['error.body']);
    // 异常消息要露出来 —— 兜底界面给用户看,消息给下一个修它的人看。
    expect(view.query('.dsh-invest-error-detail')?.textContent).toBe('boom from child');
    expect(view.query('.dsh-invest-retry')?.textContent).toBe(DICT_EN['error.retry']);
    spy.mockRestore();
    armed = false;
    view.unmount();
  });

  test('点重试会重新挂载子树(而不是要求刷新页面)', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => { /* 静音 */ });
    armed = true;
    const view = mount(
      <InvestErrorBoundary t={t}>
        <Boom />
      </InvestErrorBoundary>,
    );
    expect(view.query('[role="alert"]')).not.toBeNull();

    // 让子节点恢复正常,再点重试。
    armed = false;
    const button = view.query('.dsh-invest-retry') as HTMLButtonElement;
    await flush(() => { button.click(); });

    expect(view.query('[role="alert"]')).toBeNull();
    expect(view.query('[data-testid="recovered"]')).not.toBeNull();
    spy.mockRestore();
    view.unmount();
  });
});

describe('tab 根确实把面板包在边界里', () => {
  test('面板渲染期抛错时给出兜底界面(接线不止是「写了 import」)', () => {
    /*
     * 触发点用**真的会抛的页面组件**(投资策略 tab 就是走这条路渲染固定页),
     * 而不是断言组件树里出现了边界类型:类型相等只能证明「写了这一层」,
     * 不能证明异常真的会被它接住。
     */
    const spy = vi.spyOn(console, 'error').mockImplementation(() => { /* 静音 React 的重复上报 */ });
    function HostilePage(): ReactElement {
      throw new Error('hostile page');
    }
    const localeSource = createLocaleSource();

    const view = mount(<InvestTab localeSource={localeSource} page={HostilePage} />);
    expect(view.query('[role="alert"]')).not.toBeNull();
    expect(view.text()).toContain(DICT_EN['error.title']);
    expect(view.query('.dsh-invest-error-detail')?.textContent).toBe('hostile page');
    spy.mockRestore();
    view.unmount();
  });
});
