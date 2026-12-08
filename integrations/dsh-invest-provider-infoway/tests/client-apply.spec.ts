/**
 * 客户端入口:只注册 `plugins.bundle.config`,二次挂载去重,服务缺席时失败开放。
 *
 * 设置表单组件由宿主 UI primitives 组成(它们的 app-bundle 依赖不进 isolated
 * node_modules),所以这里用 `vi.mock` 换掉 `settings.ts`;真实表单的行为由
 * e2e `e2e/integrations/dsh-invest-provider-infoway/ui/14-infoway-plugin-page.spec.ts` 在浏览器里验证。
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/client/settings.ts', () => {
  const InfowaySettings = (): null => null;
  return {
    InfowaySettings,
    createSettingsForm: () => ({
    inject: () => ({
      hooks: {
        infowaySettings: { getSnapshot: () => ({}), subscribe: () => () => {} },
        infowaySecret: { getSnapshot: () => ({ configured: false }), subscribe: () => () => {} },
      },
      edit: () => {},
      resetField: () => {},
      save: () => {},
      discard: () => {},
    }),
    dispose: () => {},
    }),
  };
});

const { apply } = await import('../src/client/index.ts');
const { InfowaySettings } = await import('../src/client/settings.ts');

/** 一个只记注册的客户端 context。 */
function fakeCtx(options: { configForms?: boolean; scope?: boolean } = {}) {
  const entries: Array<{ options: Record<string, unknown>; component: unknown }> = [];
  const warnings: string[] = [];
  const slots = {
    entries: (name: string) => (name === 'plugins.bundle.config' ? entries : []),
    inject: (_name: string, create: () => unknown) => create(),
    register: (registration: Record<string, unknown>, component: unknown) => {
      entries.push({ options: registration, component });
      return () => { /* 测试里不撤 */ };
    },
  };
  const configForms = {
    get: (namespace: string) => (options.scope === false
      ? undefined
      : { getSnapshot: () => ({}), subscribe: () => () => {}, mutate: async () => true, namespace }),
  };
  const ctx = {
    slots,
    inject: (deps: readonly string[], create: (injected: { get(name: string): unknown }) => unknown) => {
      const value = options.configForms === false ? undefined : configForms;
      create({ get: (name: string) => (name === 'configForms' ? value : undefined) });
    },
    effect: (create: () => (() => void) | void) => { create(); },
    logger: () => ({ warn: (message: string) => warnings.push(message), info: () => { /* 静音 */ } }),
  };
  return { ctx, entries, warnings };
}

describe('client apply', () => {
  it('挂一个带包名 key 的 plugins.bundle.config,重复 apply 不再挂', () => {
    const { ctx, entries } = fakeCtx();
    apply(ctx as never);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.options).toMatchObject({ name: 'plugins.bundle.config', key: 'dsh-invest-provider-infoway' });
    // 注入面必须挂在注册选项上,否则组件拿不到 hooks、会渲染成 null。
    expect(typeof entries[0]!.options['inject']).toBe('function');
    expect(entries[0]!.component).toBe(InfowaySettings);
    apply(ctx as never);
    expect(entries).toHaveLength(1);
  });

  it('configForms 缺席:安静跳过,不影响插件其余部分', () => {
    const { ctx, entries, warnings } = fakeCtx({ configForms: false });
    expect(() => apply(ctx as never)).not.toThrow();
    expect(entries).toHaveLength(0);
    expect(warnings.join('\n')).toMatch(/configForms/);
  });

  it('命名空间缺席:不挂空设置页', () => {
    const { ctx, entries, warnings } = fakeCtx({ scope: false });
    apply(ctx as never);
    expect(entries).toHaveLength(0);
    expect(warnings.join('\n')).toMatch(/配置命名空间/);
  });

  it('slots 形状不符:只告警', () => {
    const warnings: string[] = [];
    const ctx = {
      slots: {},
      inject: () => {},
      effect: () => {},
      logger: () => ({ warn: (message: string) => warnings.push(message), info: () => {} }),
    };
    expect(() => apply(ctx as never)).not.toThrow();
    expect(warnings.join('\n')).toMatch(/slots/);
  });
});
