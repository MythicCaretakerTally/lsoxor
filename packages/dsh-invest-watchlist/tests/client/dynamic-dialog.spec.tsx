// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 新建动态分组弹窗：模型默认项、创建入参与错误态。
 */
import { describe, expect, it, vi } from 'vitest';
import { DynamicGroupDialog } from '../../src/client/components/dynamic-group-dialog.tsx';
import { DICT_EN, DICT_ZH, interpolate, type Translate } from '../../src/client/i18n.ts';
import type { DynamicApi } from '../../src/client/dynamic.ts';
import { flush, mount } from './helpers/kit.ts';

const t: Translate = (key, vars) => interpolate(DICT_EN[key as keyof typeof DICT_EN] ?? String(key), vars);

function dynamicApi(overrides: Partial<DynamicApi> = {}): DynamicApi {
  return {
    models: async () => ({
      ok: true,
      models: [
        { provider: 'p1', id: 'm1', name: 'Model 1' },
        { provider: 'p2', id: 'm2', name: 'Model 2' },
      ],
      default: { provider: 'p2', id: 'm2' },
    }),
    create: vi.fn(async () => ({ ok: true as const, groupId: 'g-new' })),
    run: vi.fn(async () => ({ ok: true as const, groupId: 'g-old' })),
    ...overrides,
  };
}

describe('动态分组弹窗', () => {
  it('加载默认模型,创建时带 prompt/名称/模型', async () => {
    const tokens: string[] = [];
    const create = vi.fn(async (_input: unknown) => ({ ok: true as const, groupId: 'g-new' }));
    const dynamic = dynamicApi({ create });
    const view = mount(
      <DynamicGroupDialog
        t={t}
        dynamicApi={dynamic}
        onCreated={(id) => tokens.push(id)}
        onClose={() => tokens.push('close')}
      />,
    );
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const model = document.querySelector('[data-testid="dynamic-model"]') as HTMLButtonElement;
    expect(model.getAttribute('aria-label')).toContain('Model 2');
    // 没有数据源选择：填了问句就能创建。
    expect((document.querySelector('[data-testid="dynamic-create"]') as HTMLButtonElement).disabled).toBe(false);
    expect(document.querySelector('[data-testid="dynamic-sources"]')).toBeNull();

    await flush(async () => {
      const prompt = document.querySelector('[data-testid="dynamic-prompt"]') as HTMLTextAreaElement;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(prompt, '成交额前 2');
      prompt.dispatchEvent(new Event('input', { bubbles: true }));
      const name = document.querySelector('[data-testid="dynamic-name"]') as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, '成交额');
      name.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const button = document.querySelector('[data-testid="dynamic-create"]') as HTMLButtonElement;
    await flush(() => button.click());
    expect(document.querySelector('[data-testid="dynamic-progress"]')).not.toBeNull();
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 500)); });
    expect(document.querySelector('[data-testid="dynamic-progress"]')?.textContent)
      .toContain(DICT_EN['dynamic.progressDone']);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      name: '成交额',
      prompt: '成交额前 2',
      provider: 'p2',
      model: 'm2',
    }));
    expect(create.mock.calls[0]?.[0]).not.toHaveProperty('sources');
    expect(create.mock.calls[0]?.[0]).not.toHaveProperty('autoRefresh');
    expect(create.mock.calls[0]?.[0]).not.toHaveProperty('intervalSec');
    expect(tokens).toContain('g-new');
    view.unmount();
  });

  it('窄屏页面壳不画 Modal,标题与返回走页面 header', async () => {
    const closed: string[] = [];
    const view = mount(
      <DynamicGroupDialog
        t={t}
        dynamicApi={dynamicApi()}
        variant="page"
        onCreated={() => {}}
        onClose={() => closed.push('close')}
      />,
    );
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    const page = document.querySelector('[data-testid="dynamic-page"]');
    expect(page).not.toBeNull();
    expect(page?.textContent).toContain(DICT_EN['dynamic.title']);
    expect(page?.querySelector('[data-testid="dynamic-prompt"]')).not.toBeNull();
    expect(page?.querySelector('[data-testid="dynamic-create"]')).not.toBeNull();
    const back = [...(page?.querySelectorAll('button') ?? [])]
      .find((one) => one.getAttribute('aria-label') === DICT_EN['pageStack.back']);
    expect(back).not.toBeUndefined();
    await flush(() => back?.click());
    expect(closed).toEqual(['close']);
    view.unmount();
  });

  it('模型是宿主 Menu:按供应商分组,选中后回写触发器', async () => {
    const view = mount(
      <DynamicGroupDialog
        t={t}
        dynamicApi={dynamicApi()}
        onCreated={() => {}}
        onClose={() => {}}
      />,
    );
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const trigger = document.querySelector('[data-testid="dynamic-model"]') as HTMLButtonElement;
    expect(trigger.getAttribute('aria-label')).toContain('Model 2');
    await flush(() => trigger.click());
    expect(document.querySelector('[role="menu"]')?.textContent).toContain('p1');
    const item = [...document.querySelectorAll('[role="menuitem"]')]
      .find((one) => one.textContent === 'Model 1') as HTMLButtonElement | undefined;
    expect(item).toBeDefined();
    await flush(() => item?.click());
    expect(document.querySelector('[data-testid="dynamic-model"]')?.getAttribute('aria-label'))
      .toContain('Model 1');
    view.unmount();
  });

  it('表单不再有自动更新开关与周期', async () => {
    const view = mount(
      <DynamicGroupDialog
        t={t}
        dynamicApi={dynamicApi()}
        onCreated={() => {}}
        onClose={() => {}}
      />,
    );
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(document.querySelector('[role="switch"]')).toBeNull();
    expect(document.querySelector('[data-testid="dynamic-interval"]')).toBeNull();
    view.unmount();
  });

  it('模型读取失败时在页脚报错并可就地重试', async () => {
    const models = vi.fn()
      .mockResolvedValueOnce({ ok: false as const, message: 'models down' })
      .mockResolvedValueOnce({
        ok: true as const,
        models: [{ provider: 'p1', id: 'm1', name: 'Model 1' }],
      });
    const view = mount(
      <DynamicGroupDialog
        t={t}
        dynamicApi={dynamicApi({ models })}
        onCreated={() => {}}
        onClose={() => {}}
      />,
    );
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(document.querySelector('[data-testid="dynamic-error"]')?.textContent).toContain('models down');
    const retry = [...document.querySelectorAll('button')]
      .find((one) => one.textContent === DICT_EN['surface.retry']);
    expect(retry).toBeDefined();
    await flush(() => retry?.click());
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(models).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[data-testid="dynamic-error"]')).toBeNull();
    expect((document.querySelector('[data-testid="dynamic-model"]') as HTMLButtonElement).disabled).toBe(false);
    view.unmount();
  });

  it('给已有动态分组更新时走 run,不新建分组', async () => {
    const run = vi.fn(async () => ({ ok: true as const, groupId: 'g-old' }));
    const updated: string[] = [];
    const view = mount(
      <DynamicGroupDialog
        t={t}
        dynamicApi={dynamicApi({ run })}
        group={{
          id: 'g-old', name: '老分组', prompt: '成交额前 2', provider: 'p2', model: 'm2',
        }}
        onCreated={() => {}}
        onUpdated={(id) => updated.push(id)}
        onClose={() => {}}
      />,
    );
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect((document.querySelector('[data-testid="dynamic-prompt"]') as HTMLTextAreaElement).value).toBe('成交额前 2');
    (document.querySelector('[data-testid="dynamic-create"]') as HTMLButtonElement).click();
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 500)); });
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ groupId: 'g-old', prompt: '成交额前 2' }));
    expect(updated).toContain('g-old');
    view.unmount();
  });

  it('名称留空时不把 prompt 当名称发给 host', async () => {
    const create = vi.fn(async () => ({ ok: true as const, groupId: 'g-auto' }));
    const view = mount(
      <DynamicGroupDialog
        t={t}
        dynamicApi={dynamicApi({ create })}
        onCreated={() => {}}
        onClose={() => {}}
      />,
    );
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const prompt = document.querySelector('[data-testid="dynamic-prompt"]') as HTMLTextAreaElement;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(prompt, '成交额前 2');
    prompt.dispatchEvent(new Event('input', { bubbles: true }));
    (document.querySelector('[data-testid="dynamic-create"]') as HTMLButtonElement).click();
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(create).toHaveBeenCalledWith(expect.not.objectContaining({ name: expect.anything() }));
    view.unmount();
  });

  it('没有模型时禁用创建;空 prompt 提交给可读错误', async () => {
    const view = mount(
      <DynamicGroupDialog
        t={t}
        dynamicApi={dynamicApi({ models: async () => ({ ok: true, models: [] }) })}
        onCreated={() => {}}
        onClose={() => {}}
      />,
    );
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect((document.querySelector('[data-testid="dynamic-create"]') as HTMLButtonElement).disabled).toBe(true);
    expect((document.body.textContent ?? '')).toContain('No host model available');
    view.unmount();

    const view2 = mount(
      <DynamicGroupDialog
        t={t}
        dynamicApi={dynamicApi()}
        onCreated={() => {}}
        onClose={() => {}}
      />,
    );
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    (document.querySelector('[data-testid="dynamic-create"]') as HTMLButtonElement).click();
    await flush(async () => {});
    expect((document.body.textContent ?? '')).toContain('Enter a screen prompt.');
    view2.unmount();
  });

  it('中文文案:标题、字段与生成状态都走字典', async () => {
    const zh: Translate = (key, vars) =>
      interpolate(DICT_ZH[key as keyof typeof DICT_ZH] ?? String(key), vars);
    const view = mount(
      <DynamicGroupDialog
        t={zh}
        dynamicApi={dynamicApi()}
        onCreated={() => {}}
        onClose={() => {}}
      />,
    );
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const text = document.body.textContent ?? '';
    expect(text).toContain(DICT_ZH['dynamic.title']);
    expect(text).toContain(DICT_ZH['dynamic.prompt']);
    expect(text).toContain(DICT_ZH['dynamic.model']);
    expect(text).toContain(DICT_ZH['dynamic.name']);
    view.unmount();
  });
});
