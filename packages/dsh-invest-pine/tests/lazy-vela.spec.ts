// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 惰性 Vela 引擎:模块求值时不碰 Vela,第一次 prepare 才加载。
 *
 * 这一条钉的是**加载时机**,不是 Pine 语法:子插件的 client bundle 如果在顶层
 * import `@luxalgo/vela-pinets`,会抢在核心 workspace 之前注入 Vela 样式,图表
 * 界面会塌。这里把模块替身成可观测的构造器,证明默认路径确实延迟到 prepare。
 *
 * @module tests/lazy-vela
 */
import { describe, expect, it, vi } from 'vitest';

const ledger = vi.hoisted(() => ({
  created: [] as string[],
  prepared: [] as Array<{ source: string; id: string }>,
}));

vi.mock('@luxalgo/vela-pinets', () => {
  class Base {
    prepare(source: string, id: string): Promise<unknown> {
      ledger.prepared.push({ source, id });
      return Promise.resolve({ props: {}, inputs: [] });
    }
    execute(req: unknown): unknown {
      return { req };
    }
  }
  return {
    PineEngine: class extends Base {
      constructor() {
        super();
        ledger.created.push('main');
      }
    },
    PineWorkerEngine: class extends Base {
      constructor() {
        super();
        ledger.created.push('worker');
      }
    },
  };
});

import { createPineEngine } from '../src/client/engine.ts';

describe('惰性 Vela 引擎', () => {
  it('构造时不加载;第一次 prepare 才建主线程引擎,execute 随后委托', async () => {
    ledger.created.length = 0;
    ledger.prepared.length = 0;
    const engine = createPineEngine({ worker: false, runtime: { run: vi.fn() } });
    const vela = engine.velaEngine?.() as {
      language: string;
      capabilities: Record<string, boolean>;
      prepare(source: string, id: string): Promise<unknown>;
      execute(req: unknown): unknown;
    };

    expect(vela.language).toBe('pine');
    expect(vela.capabilities).toEqual({
      streaming: true,
      visibleRange: true,
      inputs: true,
      props: true,
    });
    expect(ledger.created).toEqual([]);
    expect(() => vela.execute({})).toThrow('prepare');
    await expect(vela.prepare('plot(close)', 'i1')).resolves.toMatchObject({ props: {} });
    expect(ledger.created).toEqual(['main']);
    expect(ledger.prepared).toEqual([{ source: 'plot(close)', id: 'i1' }]);
    expect(vela.execute({ market: {} })).toEqual({ req: { market: {} } });
    // 第二次 prepare 复用同一个实例。
    await vela.prepare('plot(open)', 'i2');
    expect(ledger.created).toEqual(['main']);
  });

  it('worker 版本走 PineWorkerEngine;load 注入优先于默认动态 import', async () => {
    ledger.created.length = 0;
    const load = vi.fn(async () => ({
      prepare: async () => ({}),
      execute: () => ({}),
    }));
    const engine = createPineEngine({
      worker: true,
      workerAvailable: () => true,
      load,
      runtime: { run: vi.fn() },
    });
    const vela = engine.velaEngine?.() as { prepare(s: string, id: string): Promise<unknown> };
    await vela.prepare('x', 'i');
    expect(load).toHaveBeenCalledWith(true);
    expect(ledger.created).toEqual([]);

    const workerEngine = createPineEngine({
      worker: true,
      workerAvailable: () => true,
      runtime: { run: vi.fn() },
    });
    const workerVela = workerEngine.velaEngine?.() as { prepare(s: string, id: string): Promise<unknown> };
    await workerVela.prepare('x', 'i');
    expect(ledger.created).toEqual(['worker']);
  });
});
