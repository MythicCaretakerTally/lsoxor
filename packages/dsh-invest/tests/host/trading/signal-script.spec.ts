// free signals: https://194-242-56-10.sslip.io/m/gh
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFileStore, type FileStore } from '../../../src/host/trading/file-store.ts';
import {
  DEFAULT_SIGNAL_PLOT,
  DEFAULT_SIGNAL_TIMEFRAME,
  MAX_SIGNAL_SCRIPT_CHARS,
  parseSignalConfig,
  readSignalScript,
  removeSignalScript,
  selectSignalPlot,
  signalConfigPath,
  signalScriptPath,
  signalTransitions,
  writeSignalScript,
} from '../../../src/host/trading/signal-script.ts';
import type { IndicatorBar } from '../../../src/shared/indicator/engine.ts';
import { instrumentKeyOf, type Strategy } from '../../../src/shared/trading/index.ts';

let root = '';
let store: FileStore;

const strategy: Strategy = { id: 's1', slug: 'main', name: 'Main', createdAt: 1, updatedAt: 1 };

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-invest-signal-script-'));
  store = createFileStore({ root });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** 一根 bar。 */
function bar(time: number, close = 100): IndicatorBar {
  return { time, open: close, high: close, low: close, close };
}

describe('路径', () => {
  it('脚本与配置都在策略目录下', () => {
    expect(signalScriptPath(strategy)).toBe('strategies/main/signal.pine');
    expect(signalConfigPath(strategy)).toBe('strategies/main/signal.json');
  });
});

describe('readSignalScript', () => {
  it('没有脚本时返回 undefined', async () => {
    expect(await readSignalScript(store, strategy)).toBeUndefined();
  });

  it('没有配置时用默认值', async () => {
    await store.replace(signalScriptPath(strategy), 'plot(close, title="signal")');
    const script = await readSignalScript(store, strategy);
    expect(script).toMatchObject({
      script: 'plot(close, title="signal")',
      config: { timeframe: DEFAULT_SIGNAL_TIMEFRAME, plot: DEFAULT_SIGNAL_PLOT },
    });
  });

  it('坏配置降级成默认值，脚本仍然可用', async () => {
    await store.replace(signalScriptPath(strategy), 'plot(close)');
    await writeFile(join(root, signalConfigPath(strategy)), '{not json', 'utf8');
    const script = await readSignalScript(store, strategy);
    expect(script?.config).toEqual({ timeframe: DEFAULT_SIGNAL_TIMEFRAME, plot: DEFAULT_SIGNAL_PLOT });
  });

  it('读脚本遇到 ENOENT 之外的错误照抛', async () => {
    const broken = { ...store, async readText() { throw new TypeError('bug'); } } as unknown as FileStore;
    await expect(readSignalScript(broken, strategy)).rejects.toThrow('bug');
  });
});

describe('writeSignalScript', () => {
  it('脚本与配置一起落盘，脚本补一个结尾换行', async () => {
    const written = await writeSignalScript(store, strategy, {
      script: 'plot(close, title="signal")',
      timeframe: '5m',
      plot: 'my-signal',
    });
    expect(written.script.endsWith('\n')).toBe(true);
    expect(written.config).toEqual({ timeframe: '5m', plot: 'my-signal' });
    expect(await store.readText(signalConfigPath(strategy))).toContain('"timeframe": "5m"');
    const readBack = await readSignalScript(store, strategy);
    expect(readBack?.config).toEqual({ timeframe: '5m', plot: 'my-signal' });
  });

  it('拒绝空脚本、超长脚本与非法周期', async () => {
    await expect(writeSignalScript(store, strategy, { script: '   ' })).rejects.toThrow('empty');
    await expect(writeSignalScript(store, strategy, { script: 'x'.repeat(MAX_SIGNAL_SCRIPT_CHARS + 1) }))
      .rejects.toThrow('too long');
    await expect(writeSignalScript(store, strategy, { script: 'plot(close)', timeframe: '1q' }))
      .rejects.toThrow('timeframe');
    await expect(writeSignalScript(store, strategy, { script: 'plot(close)', plot: '' }))
      .rejects.toThrow('plot');
  });

  it('写失败时不留半份配置', async () => {
    const failing = {
      ...store,
      async replace() { throw new Error('disk full'); },
    } as unknown as FileStore;
    await expect(writeSignalScript(failing, strategy, { script: 'plot(close)' })).rejects.toThrow('disk full');
    expect(await readSignalScript(store, strategy)).toBeUndefined();
  });
});

describe('removeSignalScript', () => {
  it('删掉脚本与配置；重复删除不抛', async () => {
    await writeSignalScript(store, strategy, { script: 'plot(close)' });
    expect(await removeSignalScript(store, strategy)).toBe(true);
    expect(await readSignalScript(store, strategy)).toBeUndefined();
    expect(await removeSignalScript(store, strategy)).toBe(false);
  });
});

describe('parseSignalConfig', () => {
  it('接受契约周期并把 Vela 别名归一到契约写法；短标题降级', () => {
    expect(parseSignalConfig({ timeframe: '1h', plot: 'a' })).toEqual({ timeframe: '1h', plot: 'a' });
    expect(parseSignalConfig({ timeframe: '60', plot: 'a' })).toEqual({ timeframe: '1h', plot: 'a' });
    expect(parseSignalConfig({ timeframe: '1q', plot: 'x'.repeat(65) }))
      .toEqual({ timeframe: DEFAULT_SIGNAL_TIMEFRAME, plot: DEFAULT_SIGNAL_PLOT });
    expect(parseSignalConfig(null)).toEqual({ timeframe: DEFAULT_SIGNAL_TIMEFRAME, plot: DEFAULT_SIGNAL_PLOT });
  });
});

describe('selectSignalPlot', () => {
  const output = {
    plots: [
      { title: 'fast', values: [1] },
      { title: 'My Signal', values: [2] },
      { title: 'slow', values: [3] },
    ],
  };

  it('精确匹配优先，其次是含 signal 的标题，最后退回第一条', () => {
    expect(selectSignalPlot(output, 'slow')?.title).toBe('slow');
    expect(selectSignalPlot(output, 'missing')?.title).toBe('My Signal');
    expect(selectSignalPlot({ plots: [{ title: 'a', values: [] }, { title: 'b', values: [] }] }, 'x')?.title).toBe('a');
  });

  it('没有线时返回 undefined', () => {
    expect(selectSignalPlot({ plots: [] }, 'signal')).toBeUndefined();
  });
});

describe('signalTransitions', () => {
  const bars = [bar(1000, 10), bar(2000, 11), bar(3000, 12), bar(4000, 13), bar(5000, 14)];

  it('只在 >0 / <0 / 0 之间切换时产生信号', () => {
    const signals = signalTransitions({
      executorSessionId: 'r1',
      strategyId: 's1',
      instrument: { venue: 'binance', ticker: 'BTC/USDT' },
      timeframe: '1m',
      plot: 'signal',
      bars,
      values: [0, 1, 1, -1, 0],
    });
    expect(signals.map((signal) => signal.digest.split('转为 ')[1]?.split(',')[0]))
      .toEqual(['long', 'short', 'flat']);
    expect(signals[0]).toMatchObject({
      executorSessionId: 'r1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, kind: 'bar.close', at: 2000,
      dedupeKey: `pine:s1:${instrumentKeyOf({ venue: 'binance', ticker: 'BTC/USDT' })}:2000`, severity: 'attention',
    });
  });

  it('null 保持上一状态，不产生假平仓', () => {
    const signals = signalTransitions({
      strategyId: 's1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, timeframe: '1m', plot: 'signal',
      bars, values: [1, null, null, 1, -1],
    });
    expect(signals).toHaveLength(2);
    expect(signals.map((signal) => signal.at)).toEqual([1000, 5000]);
  });

  it('after / through 限定窗口，但状态仍从整个序列推出来', () => {
    const signals = signalTransitions({
      strategyId: 's1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, timeframe: '1m', plot: 'signal',
      bars, values: [1, 1, -1, 0, 1], after: 2000, through: 4000,
    });
    expect(signals.map((signal) => signal.at)).toEqual([3000, 4000]);
  });

  it('值从头到尾不变时只在第一根报一次「转为多」', () => {
    const signals = signalTransitions({
      strategyId: 's1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, timeframe: '1m', plot: 'signal',
      bars, values: [1, 1, 1, 1, 1],
    });
    expect(signals.map((signal) => signal.at)).toEqual([1000]);
  });

  it('数组比 bars 短时只算到短的那一头', () => {
    const signals = signalTransitions({
      strategyId: 's1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, timeframe: '1m', plot: 'signal',
      bars, values: [0, 1],
    });
    expect(signals).toHaveLength(1);
    expect(signals[0]?.at).toBe(2000);
  });
});

describe('readSignalScript 缓存', () => {
  it('文件身份没变时复用脚本与配置；写后重新读', async () => {
    const original = store.readText.bind(store);
    let reads = 0;
    store.readText = (path: string): Promise<string> => {
      reads += 1;
      return original(path);
    };
    await writeSignalScript(store, strategy, { script: 'plot(close, title="signal")' });
    reads = 0;
    expect((await readSignalScript(store, strategy))?.script).toContain('plot');
    expect(reads).toBe(2);
    expect((await readSignalScript(store, strategy))?.script).toContain('plot');
    expect(reads).toBe(2);

    await writeSignalScript(store, strategy, { script: 'plot(open, title="signal")' });
    reads = 0;
    expect((await readSignalScript(store, strategy))?.script).toContain('plot(open');
    expect(reads).toBe(2);
  });
});
