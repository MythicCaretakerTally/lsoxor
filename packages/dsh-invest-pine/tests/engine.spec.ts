/**
 * 客户端适配器的行为面。
 *
 * `pinets` 被替身取代(真实现由 tests/host-engine.spec.ts 跑),所以这里能精确
 * 构造 `context.plots` / `context.warnings` / 抛错形状,而不依赖脚本语义。
 * `vela-pinets` 不替身:默认工厂的两个构造器必须真的存在,才能证明「Worker 优先、
 * 失败退回主线程」不是一句注释。
 */
import { PineEngine, PineWorkerEngine } from '@luxalgo/vela-pinets';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPineEngine } from '../src/client/engine.ts';
import type { IndicatorBar } from 'dsh-invest';

const pinets = vi.hoisted(() => ({ run: vi.fn() }));

vi.mock('pinets', () => ({
  // vela-pinets 也 import 这三个名字;替身必须让它的模块图能完成初始化。
  PineTS: class {
    private readonly bars: readonly unknown[];
    constructor(bars: readonly unknown[]) {
      this.bars = bars;
    }
    run(script: string | { source: string; inputs?: Record<string, unknown> }): unknown {
      const source = typeof script === 'string' ? script : script.source;
      const inputs = typeof script === 'string' ? undefined : script.inputs;
      return pinets.run(source, this.bars, inputs);
    }
  },
  Context: class {},
  Indicator: class {
    readonly source: string;
    readonly inputs?: Record<string, unknown>;
    constructor(source: string, inputs?: Record<string, unknown>) {
      this.source = source;
      this.inputs = inputs;
    }
  },
}));

const BARS: IndicatorBar[] = [
  { time: 1_700_000_000_000, open: 10, high: 11, low: 9, close: 10.5 },
  { time: 1_700_000_060_000, open: 10.5, high: 12, low: 10, close: 11.5 },
];

beforeEach(() => {
  pinets.run.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => { /* 降级路径本来就会告警 */ });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('createPineEngine', () => {
  it('声明 pine / client / 能力', () => {
    const engine = createPineEngine({ runtime: { run: vi.fn() } });
    expect(engine.language).toBe('pine');
    expect(engine.side).toBe('client');
    expect(engine.capabilities).toEqual({ incremental: true, visibleRange: true, inputs: true });
  });

  it('注入了 runtime 时原样委托(含 inputs 与 signal)', async () => {
    const output = { plots: [{ title: 'x', values: [1] }], warnings: [] };
    const run = vi.fn().mockResolvedValue(output);
    const engine = createPineEngine({ runtime: { run } });
    const controller = new AbortController();
    const inputs = { length: 20 };

    await expect(engine.run('study', BARS, { inputs, signal: controller.signal }))
      .resolves.toBe(output);
    expect(run).toHaveBeenCalledWith('study', BARS, { inputs, signal: controller.signal });
  });

  it('默认 runtime 把 inputs 交给 pinets Indicator', async () => {
    pinets.run.mockResolvedValueOnce({ plots: {}, warnings: [] });
    await createPineEngine().run('plot(close)', BARS, { inputs: { length: 20 } });
    expect(pinets.run).toHaveBeenCalledWith('plot(close)', expect.any(Array), { length: 20 });
  });

  it('默认 runtime 把 pinets 的 plots 映射成 { title, color, values }', async () => {
    pinets.run.mockResolvedValue({
      plots: {
        '#0': {
          data: [
            { value: 10.5, options: { color: '#2962ff' } },
            { value: Number.NaN, options: {} },
          ],
          options: { overlay: false },
        },
        Close: {
          title: 'Close',
          options: { color: '#F23645' },
          data: [{ value: 12, options: { color: '#ignored' } }],
        },
        Open: {
          title: 'Open',
          data: [{ value: 11, options: {} }],
        },
        Empty: { title: 'Empty' },
        Broken: null,
        __labels__: { data: [{ value: [] }] },
      },
      warnings: [
        { message: 'out of bounds', method: 'series.get', bar: 3 },
        { message: 'explicit line', line: 12, bar: 99 },
        { message: 'no position' },
        { method: 'anonymous' },
      ],
    });

    const output = await createPineEngine().run('plot(close)', BARS);

    // values 与输入 bars 等长(这里 2 根);短序列补 null。
    expect(output.plots).toEqual([
      // 没有 title 时用 plots 的 key;颜色从第一个数据点取。
      { title: '#0', color: '#2962ff', values: [10.5, null] },
      // 条目级颜色优先于数据点颜色。
      { title: 'Close', color: '#F23645', values: [12, null] },
      // 完全没有颜色时不写 color 字段。
      { title: 'Open', values: [11, null] },
      { title: 'Empty', values: [null, null] },
      // 非对象条目退化成一条空线,而不是让整次运行失败。
      { title: 'Broken', values: [null, null] },
    ]);
    expect(output.warnings).toEqual([
      // pinets 的 bar 是 0 基,契约的 line 是 1 基。
      { message: 'out of bounds', line: 4 },
      // 显式 line 优先于 bar。
      { message: 'explicit line', line: 12 },
      { message: 'no position' },
    ]);
    // key 以 __ 开头的是绘图容器,不是指标线。
    expect(output.plots.some((plot) => plot.title.startsWith('__'))).toBe(false);
  });

  it('values 与 barCount 对齐:短序列补 null,长序列截断', async () => {
    pinets.run.mockResolvedValueOnce({
      plots: { short: { title: 'short', data: [{ value: 1 }] } },
      warnings: [],
    });
    pinets.run.mockResolvedValueOnce({
      plots: { long: { title: 'long', data: [{ value: 1 }, { value: 2 }, { value: 3 }] } },
      warnings: [],
    });
    const engine = createPineEngine();

    const short = await engine.run('x', BARS);
    expect(short.plots[0]?.values).toEqual([1, null]);

    const long = await engine.run('x', BARS);
    expect(long.plots[0]?.values).toEqual([1, 2]);
  });

  it('context.plots / context.warnings 形状不对时退化成空数组', async () => {
    pinets.run.mockResolvedValueOnce({ plots: null, warnings: 'not-an-array' });
    pinets.run.mockResolvedValueOnce({});
    const engine = createPineEngine();

    await expect(engine.run('x', BARS)).resolves.toEqual({ plots: [], warnings: [] });
    await expect(engine.run('x', BARS)).resolves.toEqual({ plots: [], warnings: [] });
  });

  it('错误归一化:line 前缀优先取 error.line / loc.line / line N / at L:C', async () => {
    const cases: { thrown: unknown; message: string }[] = [
      { thrown: { line: 7, message: 'boom' }, message: 'line 7: boom' },
      { thrown: { loc: { line: 8 }, message: 'boom' }, message: 'line 8: boom' },
      { thrown: new Error('line 9: boom'), message: 'line 9: boom' },
      {
        thrown: new Error('Failed to transpile Pine Script version 6: Unexpected token EOF at 3:6'),
        message: 'line 3: Failed to transpile Pine Script version 6: Unexpected token EOF at 3:6',
      },
      { thrown: new Error('boom'), message: 'boom' },
      { thrown: 'plain string', message: 'plain string' },
    ];

    for (const { thrown, message } of cases) {
      pinets.run.mockRejectedValueOnce(thrown);
      await expect(createPineEngine().run('x', BARS)).rejects.toMatchObject({ message });
    }
  });

  it('signal 已中止时不调用 runtime,抛 AbortError', async () => {
    const run = vi.fn();
    const engine = createPineEngine({ runtime: { run } });
    const controller = new AbortController();
    controller.abort();

    await expect(engine.run('x', BARS, { signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(run).not.toHaveBeenCalled();
  });

  it('运行结束后才中止也抛 AbortError(AbortError 不被归一化吞掉)', async () => {
    const controller = new AbortController();
    pinets.run.mockImplementationOnce(async () => {
      controller.abort();
      return { plots: {}, warnings: [] };
    });

    await expect(createPineEngine().run('x', BARS, { signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' });
  });

  it('探测到 Worker 不可用 → 直接走主线程并缓存', () => {
    const vela = vi.fn((worker: boolean) => ({ worker }));
    const engine = createPineEngine({ workerAvailable: () => false, vela });

    expect(engine.velaEngine?.()).toEqual({ worker: false });
    expect(engine.velaEngine?.()).toEqual({ worker: false });
    expect(vela.mock.calls).toEqual([[false]]);
  });

  it('Worker 可用但构造失败 → 退回主线程并缓存', () => {
    const sentinel = { worker: false };
    const vela = vi.fn((worker: boolean) => {
      if (worker) throw new Error('spawn failed');
      return sentinel;
    });
    const engine = createPineEngine({ workerAvailable: () => true, vela });

    expect(engine.velaEngine?.()).toBe(sentinel);
    expect(engine.velaEngine?.()).toBe(sentinel);
    expect(vela.mock.calls).toEqual([[true], [false]]);
  });

  it('Worker 可用且构造成功 → 用 Worker', () => {
    const sentinel = { worker: true };
    const vela = vi.fn(() => sentinel);
    const engine = createPineEngine({ workerAvailable: () => true, vela });

    expect(engine.velaEngine?.()).toBe(sentinel);
    expect(vela.mock.calls).toEqual([[true]]);
  });

  it('worker: false 不探测,直接用主线程', () => {
    const sentinel = { worker: false };
    const probe = vi.fn(() => true);
    const vela = vi.fn(() => sentinel);
    const engine = createPineEngine({ worker: false, workerAvailable: probe, vela });

    expect(engine.velaEngine?.()).toBe(sentinel);
    expect(probe).not.toHaveBeenCalled();
    expect(vela.mock.calls).toEqual([[false]]);
  });

  it('worker: false 时构造失败直接抛,且第二次调用不重复探测/告警', () => {
    const vela = vi.fn(() => { throw new Error('no in-process engine'); });
    const engine = createPineEngine({ worker: false, workerAvailable: () => true, vela });

    expect(() => engine.velaEngine?.()).toThrow('no in-process engine');
    // built 在构造前置位:第二次不再调用工厂,也不再告警。
    expect(engine.velaEngine?.()).toBeUndefined();
    expect(vela).toHaveBeenCalledTimes(1);
  });

  it('默认探测:没有 Worker 时不可用', () => {
    vi.stubGlobal('Worker', undefined);
    const vela = vi.fn((worker: boolean) => ({ worker }));
    const engine = createPineEngine({ vela });

    expect(engine.velaEngine?.()).toEqual({ worker: false });
  });

  it('默认探测:缺 Blob / URL 时不可用', () => {
    vi.stubGlobal('Worker', class {});
    vi.stubGlobal('Blob', undefined);
    expect(createPineEngine({ vela: (worker) => ({ worker }) }).velaEngine?.())
      .toEqual({ worker: false });

    vi.stubGlobal('Blob', class {});
    vi.stubGlobal('URL', undefined);
    expect(createPineEngine({ vela: (worker) => ({ worker }) }).velaEngine?.())
      .toEqual({ worker: false });
  });

  it('默认探测:能创建并撤销 Blob URL 时返回可用', () => {
    const createObjectURL = vi.fn(() => 'blob:probe');
    const revokeObjectURL = vi.fn();
    const terminate = vi.fn();
    vi.stubGlobal('Blob', class {});
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    vi.stubGlobal('Worker', class {
      terminate(): void { terminate(); }
    });

    const engine = createPineEngine({ vela: (worker) => ({ worker }) });
    expect(engine.velaEngine?.()).toEqual({ worker: true });
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:probe');
    expect(terminate).toHaveBeenCalledTimes(1);
  });

  it('默认探测:Worker 构造抛错(CSP)时返回不可用,仍撤销对象 URL', () => {
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('Blob', class {});
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:blocked', revokeObjectURL });
    vi.stubGlobal('Worker', class {
      constructor() { throw new Error('CSP blocks blob:'); }
    });

    const engine = createPineEngine({ vela: (worker) => ({ worker }) });
    expect(engine.velaEngine?.()).toEqual({ worker: false });
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:blocked');
  });

  it('默认探测:createObjectURL 抛错时不可用,且没有 URL 可撤销', () => {
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('Blob', class {});
    vi.stubGlobal('URL', {
      createObjectURL: () => { throw new Error('blob: not allowed'); },
      revokeObjectURL,
    });
    vi.stubGlobal('Worker', class {});

    const engine = createPineEngine({ vela: (worker) => ({ worker }) });
    expect(engine.velaEngine?.()).toEqual({ worker: false });
    expect(revokeObjectURL).not.toHaveBeenCalled();
  });

  it('默认工厂是惰性的:构造只建壳,Worker/主线程的选择推迟到 prepare', () => {
    const vela = createPineEngine({ workerAvailable: () => true }).velaEngine?.() as {
      language: string;
    };
    expect(vela.language).toBe('pine');
    // 实际的实例由 lazy-vela.spec 用注入 loader 钉住;这里只证明求值时不构造。
    expect(vela).not.toBeInstanceOf(PineWorkerEngine);
    expect(vela).not.toBeInstanceOf(PineEngine);
  });
});
