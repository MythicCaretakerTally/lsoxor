// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 注册/卸载:两半都只通过 `ctx.inject(['investIndicatorEngines'])` 接入。
 *
 * 这里用结构替身而不是真 cordis:要证明的是「服务缺席/形状不符时不抛错、只告警」
 * 这些装配期的失败形态 —— 它们坏掉时界面不会报错,只会静默地没有 pine 引擎。
 */
import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as host from '../src/index.ts';
import * as client from '../src/client/index.ts';
import { registerEngine } from '../src/shared/register.ts';
import type { IndicatorEngineInfo, IndicatorEngine } from 'dsh-invest';

interface FakeRegistry {
  register(engine: IndicatorEngine): () => void;
  get(language: string): IndicatorEngine | undefined;
  list(): readonly IndicatorEngineInfo[];
}

interface InjectedLike {
  get(name: string): unknown;
  effect?(fn: () => () => void, label?: string): unknown;
}

interface CtxOptions {
  serviceAtApply?: unknown;
  serviceAtInject?: unknown;
  withGet?: boolean;
  withInject?: boolean;
  withEffect?: boolean;
  /** 注入回调收到的对象自带 effect。 */
  injectedEffect?: boolean;
  /** 外层 effect 先调用回调、再抛错。 */
  effectThrows?: boolean;
  /** true = 服务稍后到位,由 `deliver` 触发注入回调。 */
  defer?: boolean;
}

function createRegistry(): FakeRegistry {
  const engines = new Map<string, IndicatorEngine>();
  return {
    register(engine) {
      engines.set(engine.language, engine);
      return () => { engines.delete(engine.language); };
    },
    get: (language) => engines.get(language),
    list: () => [...engines.values()].map(({ language, side, capabilities }) => ({
      language,
      side,
      incremental: capabilities.incremental,
    })),
  };
}

function setup(options: CtxOptions = {}) {
  const registry = createRegistry();
  const serviceAtApply = 'serviceAtApply' in options ? options.serviceAtApply : registry;
  const serviceAtInject = 'serviceAtInject' in options ? options.serviceAtInject : registry;
  const effects: { dispose: () => void; label?: string }[] = [];
  const injectedEffects: { dispose: () => void; label?: string }[] = [];
  const chartRegistrations: Array<{ id: string; language: string; make(): unknown }> = [];
  let pending: ((injected: InjectedLike) => void) | undefined;
  const investService = {
    chart: {
      defaultEngine: (contribution: { id: string; language: string; make(): unknown }) => {
        chartRegistrations.push(contribution);
        return () => {
          const index = chartRegistrations.indexOf(contribution);
          if (index >= 0) chartRegistrations.splice(index, 1);
        };
      },
    },
  };

  const injected = (service: unknown): InjectedLike => {
    const face: InjectedLike = { get: () => service };
    if (options.injectedEffect === true) {
      face.effect = (fn, label) => {
        injectedEffects.push({ dispose: fn(), label });
      };
    }
    return face;
  };
  const deliver = (service: unknown = serviceAtInject): void => {
    if (pending === undefined) throw new Error('inject 回调还没被登记');
    pending(injected(service));
  };

  const ctx: Record<string, unknown> = {};
  if (options.withGet !== false) {
    ctx.get = (name: string): unknown => (name === 'investIndicatorEngines' ? serviceAtApply : undefined);
  }
  if (options.withInject !== false) {
    ctx.inject = (deps: readonly string[], fn: (injectedFace: InjectedLike) => void): void => {
      if (deps.includes('invest')) {
        fn(injected(investService));
        return;
      }
      expect(deps).toEqual(['investIndicatorEngines']);
      if (options.defer === true) pending = fn;
      else fn(injected(serviceAtInject));
    };
  }
  if (options.withEffect !== false) {
    ctx.effect = (fn: () => () => void, label?: string): void => {
      effects.push({ dispose: fn(), label });
      if (options.effectThrows === true) throw new Error('effect rejected');
    };
  }

  return { ctx, registry, effects, injectedEffects, chartRegistrations, deliver };
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => { /* 降级路径本来就会告警 */ });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe.each([
  ['host', host, 'host'],
  ['client', client, 'client'],
] as const)('%s 半', (_name, half, side) => {
  it('导出 name 与 apply', () => {
    expect(half.name).toBe('dsh-invest-pine');
    expect(typeof half.apply).toBe('function');
  });

  it('注册 pine 引擎,disposer 撤销注册', () => {
    const { ctx, registry, effects } = setup();
    half.apply(ctx as never);

    expect(registry.get('pine')).toMatchObject({
      language: 'pine',
      side,
      capabilities: side === 'client'
        ? { incremental: true, visibleRange: true, inputs: true }
        : { incremental: false, visibleRange: false, inputs: true },
    });
    expect(registry.list()).toEqual([{
      language: 'pine',
      side,
      incremental: side === 'client',
    }]);
    const engineEffect = effects.find((one) => one.label === `pine:${side}`);
    expect(engineEffect).toBeDefined();

    engineEffect?.dispose();
    expect(registry.get('pine')).toBeUndefined();
  });

  it('注入回调自带 effect 时优先用它,外层 effect 不参与', () => {
    const { ctx, registry, effects, injectedEffects } = setup({ injectedEffect: true });
    half.apply(ctx as never);

    expect(effects).toHaveLength(0);
    const engineEffect = injectedEffects.find((one) => one.label === `pine:${side}`);
    expect(engineEffect).toBeDefined();
    expect(registry.get('pine')).toBeDefined();

    engineEffect?.dispose();
    expect(registry.get('pine')).toBeUndefined();
  });

  it('注册表拒绝(同语言重复)只告警,不把 apply 打挂', () => {
    const failing = {
      register: () => { throw new Error('duplicate pine'); },
    };
    const { ctx, effects } = setup({ serviceAtApply: failing, serviceAtInject: failing });

    expect(() => half.apply(ctx as never)).not.toThrow();
    expect(effects.some((one) => one.label === `pine:${side}`)).toBe(true);
  });

  it('effect 本身拒绝时只告警,不把 apply 打挂', () => {
    const { ctx, registry } = setup({ effectThrows: true });

    expect(() => half.apply(ctx as never)).not.toThrow();
    // 回调已经执行(注册成功),effect 的拒绝只影响卸载钩子。
    expect(registry.get('pine')).toBeDefined();
  });

  it('apply 时服务缺席只告警,不抛错;服务到位后再注册', () => {
    const { ctx, registry, deliver } = setup({
      serviceAtApply: undefined,
      serviceAtInject: undefined,
      defer: true,
    });

    expect(() => half.apply(ctx as never)).not.toThrow();
    expect(registry.get('pine')).toBeUndefined();

    // 服务晚到:同一个注入回调拿到真注册表后才注册。
    deliver(registry);
    expect(registry.get('pine')).toBeDefined();
  });

  it('服务形状不认识时只告警,不抛错也不注册', () => {
    const { ctx, registry } = setup({ serviceAtInject: { register: 'not a function' } });

    expect(() => half.apply(ctx as never)).not.toThrow();
    expect(registry.get('pine')).toBeUndefined();
  });

  it('ctx.inject 缺席时只告警,不抛错', () => {
    const { ctx, registry } = setup({ withInject: false });

    expect(() => half.apply(ctx as never)).not.toThrow();
    expect(registry.get('pine')).toBeUndefined();
  });

  it('ctx.effect 缺席时仍注册(但没有生命周期可撤销),并告警', () => {
    const { ctx, registry } = setup({ withEffect: false });

    expect(() => half.apply(ctx as never)).not.toThrow();
    expect(registry.get('pine')).toBeDefined();
  });

  it('客户端把 pine 挂到图表 defaultEngine；host 半不碰图表接缝', () => {
    const { ctx, chartRegistrations } = setup();
    half.apply(ctx as never);
    if (side === 'client') {
      expect(chartRegistrations).toHaveLength(1);
      expect(chartRegistrations[0]).toMatchObject({ id: 'dsh-invest-pine:default-engine', language: 'pine' });
      expect(chartRegistrations[0]!.make()).toBeDefined();
    } else {
      expect(chartRegistrations).toHaveLength(0);
    }
  });

  it('ctx.get 缺席时仍注册(不靠它判断服务是否就绪)', () => {
    const { ctx, registry } = setup({ withGet: false });

    expect(() => half.apply(ctx as never)).not.toThrow();
    expect(registry.get('pine')).toBeDefined();
  });
});

describe('registerEngine 的失败隔离', () => {
  it('引擎构造失败只告警,不注册也不抛错', () => {
    const { ctx, registry } = setup();

    expect(() => registerEngine(ctx as never, {
      label: 'pine:test',
      create: () => { throw new Error('boom'); },
    })).not.toThrow();

    expect(registry.get('pine')).toBeUndefined();
  });

  it('构造抛非 Error 时不抛也不注册', () => {
    const { ctx, registry } = setup();

    expect(() => registerEngine(ctx as never, {
      label: 'pine:test',
      create: () => { throw 'plain string'; },
    })).not.toThrow();
    expect(registry.get('pine')).toBeUndefined();
  });
});

describe('值层面的依赖边界', () => {
  const sources = [
    'src/index.ts',
    'src/client/index.ts',
    'src/client/engine.ts',
    'src/host/engine.ts',
    'src/shared/register.ts',
    'src/shared/run.ts',
  ];

  it('核心只以 `import type` 出现,没有值 import / 值 re-export / 副作用 import', async () => {
    for (const source of sources) {
      const text = await readFile(new URL(`../${source}`, import.meta.url), 'utf8');
      expect(text, source).not.toMatch(/import\s+(?!type\b)[^;\n]*from\s+['"]dsh-invest['"]/);
      expect(text, source).not.toMatch(/import\s+['"]dsh-invest['"]/);
      expect(text, source).not.toMatch(/export\s+(?!type\b)[^;\n]*from\s+['"]dsh-invest['"]/);
    }
  });
});
