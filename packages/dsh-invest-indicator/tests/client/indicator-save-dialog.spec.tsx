// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 新建「我的」脚本弹窗：必填、范围与保存。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { flush, mount } from './helpers/kit.ts';
import { translatorFor } from '../../src/client/i18n.ts';
import { SaveScriptDialog } from '../../src/client/picker/save-dialog.tsx';

const t = translatorFor('zh');
afterEach(() => { document.body.innerHTML = ''; });

describe('保存到我的', () => {
  it('空表单禁用提交，填写后带上范围与源码', async () => {
    const save = vi.fn(async () => {});
    const view = mount(createElement(SaveScriptDialog, { t, close: () => {}, save }));
    await flush(() => {});
    const submit = [...document.querySelectorAll<HTMLButtonElement>('button')].find((one) => one.textContent === '保存')!;
    expect(submit.disabled).toBe(true);
    const inputs = document.querySelectorAll<HTMLInputElement>('.dsh-invest-source-field input');
    await flush(() => {
      if (inputs[0] !== undefined) {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(inputs[0], '我的策略');
        inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    const code = document.querySelector<HTMLTextAreaElement>('textarea')!;
    await flush(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(code, '//@version=6\nplot(close)');
      code.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const scope = [...document.querySelectorAll<HTMLButtonElement>('.dsh-invest-source-transport button')]
      .find((one) => one.textContent?.includes('当前工作区'));
    await flush(() => { scope?.click(); });
    await flush(() => new Promise((resolve) => setTimeout(resolve, 10)));
    const form = document.querySelector('form')!;
    await flush(() => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await flush(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(save).toHaveBeenCalledWith({ title: '我的策略', scope: 'workspace', pine: '//@version=6\nplot(close)' });
    view.unmount();
  });
});
