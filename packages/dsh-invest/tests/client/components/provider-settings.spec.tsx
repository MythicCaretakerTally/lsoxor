// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 「提供商配置」页：provider 选择器、已配置列表（默认折叠）、分页与自定义面板。
 * @module tests/client/components/provider-settings
 */

import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProviderSettings } from '../../../src/client/components/provider-settings.tsx';
import { DICT_ZH, interpolate } from '../../../src/client/i18n.ts';
import { setPluginNavigation } from '../../../src/client/navigation.ts';
import type { ProviderConfigApi, ProviderConfigList } from '../../../src/client/provider-config-api.ts';
import type { ProviderConfigField, ProviderConfigPanel, ProviderConfigView } from '../../../src/shared/provider-config.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

const t = (key: string, params?: Record<string, string | number>): string =>
  interpolate(DICT_ZH[key as keyof typeof DICT_ZH] ?? key, params);

/** 一个最小组件字段。 */
const FIELDS: readonly ProviderConfigField[] = [
  { key: 'apiKey', label: { zh: 'API Key', en: 'API Key' }, kind: 'secret', env: 'DEMO_API_KEY' },
  { key: 'region', label: { zh: '区域', en: 'Region' }, kind: 'text', placeholder: { zh: 'us', en: 'us' } },
];

/** 一个未配置的 provider。 */
function viewOf(id: string, label = id, overrides: Partial<ProviderConfigView> = {}): ProviderConfigView {
  return {
    id,
    label: { zh: label, en: label },
    plugin: 'dsh-invest-test',
    fields: FIELDS,
    values: { region: 'us' },
    secrets: { apiKey: { configured: false } },
    configured: false,
    writable: true,
    ...overrides,
  };
}

/** 一个已配置的 provider（secret 有掩码）。 */
function configuredOf(id: string, label = id): ProviderConfigView {
  return viewOf(id, label, {
    secrets: { apiKey: { configured: true, masked: '••••wxyz' } },
    configured: true,
  });
}

/** 按写入值折出新视图，模拟宿主。 */
function applied(view: ProviderConfigView, values: Readonly<Record<string, string | number | boolean>>): ProviderConfigView {
  const secrets = { ...view.secrets };
  let configured = view.configured;
  for (const field of view.fields) {
    const value = values[field.key];
    if (value === undefined) continue;
    if (field.kind === 'secret') {
      const text = String(value);
      if (text.trim() === '') continue;
      secrets[field.key] = { configured: true, masked: `••••${text.slice(-4)}` };
      configured = true;
    }
  }
  return {
    ...view,
    values: { ...view.values, ...Object.fromEntries(Object.entries(values).filter(([, value]) => typeof value !== 'boolean')) } as ProviderConfigView['values'],
    secrets,
    configured,
  };
}

/** 一个记录调用的假客户端。 */
function fakeApi(providers: ProviderConfigView[]): {
  readonly api: ProviderConfigApi;
  readonly write: ReturnType<typeof vi.fn>;
  readonly list: ReturnType<typeof vi.fn>;
} {
  let current = [...providers];
  const list = vi.fn(async (): Promise<ProviderConfigList> => ({ providers: current, errors: [] }));
  const write = vi.fn(async (id: string, values: Readonly<Record<string, string | number | boolean>>) => {
    current = current.map((provider) => provider.id === id ? applied(provider, values) : provider);
    return current.find((provider) => provider.id === id)!;
  });
  return {
    api: { list, read: vi.fn(async (id: string) => current.find((provider) => provider.id === id)!), write },
    write,
    list,
  };
}

/** 受控 input 赋值要走原生 setter，否则 React 收不到 onChange。 */
function typeInto(input: Element, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** 受控 select 赋值。 */
function choose(select: Element, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
  setter.call(select, value);
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

describe('ProviderSettings', () => {
  it('选择器 + 表单：保存提交字段，成功后进入已配置列表', async () => {
    const fake = fakeApi([viewOf('demo', '示例提供商')]);
    mounted = mount(createElement(ProviderSettings, { t, api: fake.api }));
    await flush(async () => { await Promise.resolve(); });

    // 选择器默认选中第一项；secret 只给状态提示。
    const trigger = mounted.query('[data-testid="provider-config-picker-trigger"]') as HTMLButtonElement;
    expect(trigger.textContent).toContain('示例提供商');
    const secret = mounted.query('[data-testid="provider-config-form-apiKey"]') as HTMLInputElement;
    expect(secret.placeholder).toBe(DICT_ZH['prefs.providers.secretMissing']);

    await flush(() => {
      typeInto(secret, 'super-secret-value');
      const region = mounted!.query('[data-testid="provider-config-form-region"]') as HTMLInputElement;
      typeInto(region, 'eu');
    });
    const save = mounted.query('[data-testid="provider-config-form-save"]') as HTMLButtonElement;
    await flush(() => { save.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    expect(fake.write).toHaveBeenCalledWith('demo', { apiKey: 'super-secret-value', region: 'eu' });
    // 保存成功后密码框清空，已配置列表出现该卡并展开。
    const card = mounted.query('[data-testid="provider-config-card-demo"]');
    expect(card).not.toBeNull();
    // 卡片默认折叠；点开才有编辑字段。
    expect(card!.querySelector('input')).toBeNull();
    const head = card!.querySelector('.dsh-invest-provider-config-card-head')!;
    await flush(() => { head.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(card!.querySelector('input[data-testid="provider-config-demo-apiKey"]')).not.toBeNull();
    expect(mounted.text()).toContain(DICT_ZH['prefs.providers.saved']);
    expect(mounted.text()).not.toContain('super-secret-value');
  });

  it('已配置的 secret 在表单里高亮；保存后立刻从「未配置」变成「已配置」', async () => {
    const fake = fakeApi([viewOf('demo', '示例提供商')]);
    mounted = mount(createElement(ProviderSettings, { t, api: fake.api }));
    await flush(async () => { await Promise.resolve(); });

    const secret = mounted.query('[data-testid="provider-config-form-apiKey"]') as HTMLInputElement;
    expect(secret.getAttribute('data-configured')).toBeNull();
    expect(mounted.query('[data-testid="provider-config-form-apiKey-configured"]')).toBeNull();

    await flush(() => { typeInto(secret, 'new-token'); });
    const save = mounted.query('[data-testid="provider-config-form-save"]') as HTMLButtonElement;
    await flush(() => { save.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    const next = mounted.query('[data-testid="provider-config-form-apiKey"]') as HTMLInputElement;
    expect(next.getAttribute('data-configured')).toBe('true');
    expect(next.className).toContain('dsh-invest-connect-input-configured');
    expect(mounted.query('[data-testid="provider-config-form-apiKey-configured"]')).not.toBeNull();
    expect(next.placeholder).toContain('••••oken');
  });

  it('搜索过滤 provider 选项；已配置的排在选择器前面', async () => {
    const providers = [
      viewOf('p0', 'Alpha'),
      configuredOf('p1', 'Kraken'),
      viewOf('p2', 'Beta'),
    ];
    const fake = fakeApi(providers);
    mounted = mount(createElement(ProviderSettings, { t, api: fake.api }));
    await flush(async () => { await Promise.resolve(); });

    const trigger = mounted.query('[data-testid="provider-config-picker-trigger"]') as HTMLButtonElement;
    await flush(() => { trigger.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const options = [...document.querySelectorAll('[role="option"]')];
    expect(options[0]?.textContent).toContain('Kraken');

    const search = document.querySelector('[data-testid="provider-config-search"]') as HTMLInputElement;
    await flush(() => { typeInto(search, 'beta'); });
    const filtered = [...document.querySelectorAll('[role="option"]')];
    expect(filtered).toHaveLength(1);
    await flush(() => { (document.querySelector('[data-testid="provider-config-picker-option-p2"]') as HTMLElement).click(); });
    expect(trigger.textContent).toContain('Beta');
  });

  it('已配置列表默认折叠，超过一页时分页', async () => {
    const providers: ProviderConfigView[] = [];
    for (let index = 0; index < 8; index += 1) {
      providers.push(configuredOf(`c${index}`, `Configured ${String(index).padStart(2, '0')}`));
    }
    providers.push(viewOf('u0', 'Unconfigured'));
    const fake = fakeApi(providers);
    mounted = mount(createElement(ProviderSettings, { t, api: fake.api }));
    await flush(async () => { await Promise.resolve(); });

    const cards = (): Element[] => mounted!.queryAll('[data-testid^="provider-config-card-"]');
    expect(cards()).toHaveLength(6);
    // 默认折叠：卡片里没有输入控件。
    expect(cards()[0]!.querySelector('input')).toBeNull();

    // 展开第一张卡。
    const head = cards()[0]!.querySelector('.dsh-invest-provider-config-card-head')!;
    await flush(() => { head.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(cards()[0]!.querySelector('input')).not.toBeNull();

    // 第二页只剩 2 个已配置项；未配置的不进列表。
    const next = mounted.query('[data-testid="provider-config-page-next"]') as HTMLButtonElement;
    await flush(() => { next.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(cards()).toHaveLength(2);
    expect(mounted.text()).toContain(DICT_ZH['prefs.providers.page'].replace('{page}', '2').replace('{pages}', '2'));
  });

  it('选中带插件包的 provider 时给出「插件详情」入口', async () => {
    const openBundle = vi.fn();
    setPluginNavigation({ openList: vi.fn(), openBundle });
    try {
      const fake = fakeApi([viewOf('demo', '示例提供商')]);
      mounted = mount(createElement(ProviderSettings, { t, api: fake.api }));
      await flush(async () => { await Promise.resolve(); });
      const link = mounted.query('[data-testid="provider-config-open-plugin"]') as HTMLButtonElement;
      expect(link).not.toBeNull();
      await flush(() => { link.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      expect(openBundle).toHaveBeenCalledWith('dsh-invest-test');
    } finally {
      mounted?.unmount();
      mounted = undefined;
      await flush(() => { setPluginNavigation(undefined); });
    }
  });

  it('自定义面板优先于通用表单', async () => {
    const fake = fakeApi([configuredOf('demo', 'Custom')]);
    const panels: ProviderConfigPanel[] = [{
      id: 'demo',
      component: (props) => createElement('div', { 'data-custom': true }, `custom:${(props.view as ProviderConfigView).id}`),
    }];
    mounted = mount(createElement(ProviderSettings, { t, api: fake.api, panels }));
    await flush(async () => { await Promise.resolve(); });
    expect(mounted.query('[data-custom="true"]')?.textContent).toBe('custom:demo');
    // 展开卡片后也用自定义面板，不出现通用字段。
    const head = mounted.query('[data-testid="provider-config-card-demo"] .dsh-invest-provider-config-card-head')!;
    await flush(() => { head.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(mounted.queryAll('[data-custom="true"]')).toHaveLength(2);
    expect(mounted.query('[data-testid="provider-config-demo-apiKey"]')).toBeNull();
  });

  it('没有已配置项时说明，未配置的只在选择器里', async () => {
    const fake = fakeApi([viewOf('a', 'Alpha'), viewOf('b', 'Beta')]);
    mounted = mount(createElement(ProviderSettings, { t, api: fake.api }));
    await flush(async () => { await Promise.resolve(); });
    expect(mounted.text()).toContain(DICT_ZH['prefs.providers.configuredEmpty']);
    expect(mounted.queryAll('[data-testid^="provider-config-card-"]')).toHaveLength(0);
  });

  it('没有客户端时明确说明，而不是画假表单', () => {
    mounted = mount(createElement(ProviderSettings, { t }));
    expect(mounted.text()).toContain(DICT_ZH['prefs.providers.unavailable']);
  });

  it('读取失败给出可重试说明', async () => {
    const api: ProviderConfigApi = {
      list: async () => { throw new Error('boom'); },
      read: async () => viewOf('demo'),
      write: async () => viewOf('demo'),
    };
    mounted = mount(createElement(ProviderSettings, { t, api }));
    await flush(async () => { await Promise.resolve(); });
    expect(mounted.text()).toContain(DICT_ZH['prefs.providers.error'].replace('{message}', 'boom'));
    expect(mounted.text()).toContain(DICT_ZH['prefs.providers.retry']);
  });
});
