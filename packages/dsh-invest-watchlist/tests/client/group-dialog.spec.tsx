/**
 * 新建 / 重命名分组弹窗:宿主 Modal、名称校验、同名与提交动作。
 */
import { describe, expect, it, vi } from 'vitest';
import { GroupDialog } from '../../src/client/components/group-dialog.tsx';
import { DICT_EN, interpolate, type Translate } from '../../src/client/i18n.ts';
import { flush, mount } from './helpers/kit.ts';

const t: Translate = (key, vars) => interpolate(DICT_EN[key as keyof typeof DICT_EN] ?? String(key), vars);

/** 往受控输入里写值。 */
async function type(input: HTMLInputElement, value: string): Promise<void> {
  await flush(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function submitButton(): HTMLButtonElement {
  return document.querySelector('[data-testid="group-dialog-create"]') as HTMLButtonElement;
}

describe('新建分组弹窗', () => {
  it('挂在宿主 Modal 上,名称为空时不能创建', () => {
    const view = mount(<GroupDialog t={t} onClose={() => {}} onSubmit={() => {}} />);
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.getAttribute('aria-label')).toBe(DICT_EN['group.new']);
    expect(dialog?.textContent).toContain(DICT_EN['group.namePlaceholder']);
    expect(submitButton().disabled).toBe(true);
    expect(submitButton().textContent).toBe(DICT_EN['group.create']);
    view.unmount();
  });

  it('回车创建时提交去掉首尾空白的名称', async () => {
    const created: string[] = [];
    const view = mount(<GroupDialog t={t} onClose={() => {}} onSubmit={(name) => created.push(name)} />);
    const input = document.querySelector('[data-testid="group-dialog-input"]') as HTMLInputElement;
    await type(input, '  核心持仓  ');
    expect(submitButton().disabled).toBe(false);
    await flush(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(created).toEqual(['核心持仓']);
    view.unmount();
  });

  it('取消与宿主关闭都走 onClose', async () => {
    const closed = vi.fn();
    const view = mount(<GroupDialog t={t} onClose={closed} onSubmit={() => {}} />);
    await flush(() => {
      [...document.querySelectorAll('button')]
        .find((one) => one.textContent === DICT_EN['group.cancel'])?.click();
    });
    expect(closed).toHaveBeenCalledTimes(1);
    await flush(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(closed).toHaveBeenCalledTimes(2);
    view.unmount();
  });
});

describe('重命名分组弹窗', () => {
  const existingNames = [
    { id: 'g1', name: '科技' },
    { id: 'g2', name: '消费' },
  ];

  it('预填当前名字;未改名时不能提交,改名后提交 trim 过的值', async () => {
    const saved: string[] = [];
    const view = mount(
      <GroupDialog
        t={t}
        mode="rename"
        initialName="科技"
        existingNames={existingNames}
        exceptId="g1"
        onClose={() => {}}
        onSubmit={(name) => saved.push(name)}
      />,
    );
    expect(document.querySelector('[role="dialog"]')?.getAttribute('aria-label'))
      .toBe(DICT_EN['group.renameTitle']);
    expect(submitButton().textContent).toBe(DICT_EN['group.save']);
    const input = document.querySelector('[data-testid="group-dialog-input"]') as HTMLInputElement;
    expect(input.value).toBe('科技');
    expect(submitButton().disabled).toBe(true);

    await type(input, '  科技成长  ');
    expect(submitButton().disabled).toBe(false);
    await flush(() => { submitButton().click(); });
    expect(saved).toEqual(['科技成长']);
    view.unmount();
  });

  it('与其它分组同名时禁用提交并显示提示;自己不算同名', async () => {
    const view = mount(
      <GroupDialog
        t={t}
        mode="rename"
        initialName="科技"
        existingNames={existingNames}
        exceptId="g1"
        onClose={() => {}}
        onSubmit={() => {}}
      />,
    );
    const input = document.querySelector('[data-testid="group-dialog-input"]') as HTMLInputElement;
    await type(input, '消费');
    expect(submitButton().disabled).toBe(true);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(DICT_EN['group.nameTaken']);

    await type(input, '科技');
    expect(submitButton().disabled).toBe(true);
    expect(document.querySelector('[role="alert"]')).toBeNull();
    view.unmount();
  });
});
