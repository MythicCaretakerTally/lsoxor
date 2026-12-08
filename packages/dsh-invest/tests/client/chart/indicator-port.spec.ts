// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { createNativeIndicatorsApi, type NativeChartLike } from '../../../src/client/chart/indicators-port.ts';

function makeChart() {
  const handles: Array<{ id: string; title: string; nativeType?: string; visible: boolean; inputValues(): Record<string, unknown>; remove(): void }> = [];
  const chart: NativeChartLike = {
    availableNativeIndicators: async () => [
      { type: 'moving-average', title: 'Moving Average', supported: true, present: false, multiInstance: true },
    ],
    indicators: () => handles,
    addNativeIndicator: (type) => {
      const handle = {
        id: `h${handles.length + 1}`, title: type, nativeType: type, visible: true, inputValues: () => ({}),
        remove: () => { const index = handles.indexOf(handle); if (index >= 0) handles.splice(index, 1); },
      };
      handles.push(handle);
    },
  };
  return { chart, handles };
}

describe('native 指标端口', () => {
  it('添加后从 handle 差集返回 id，多实例各返回各的 handle', async () => {
    const { chart } = makeChart();
    const api = createNativeIndicatorsApi({ chart });
    const first = await api.add({ kind: 'native', type: 'moving-average' });
    const second = await api.add({ kind: 'native', type: 'moving-average' });
    expect(first).toBe('h1');
    expect(second).toBe('h2');
    expect(api.handles()).toHaveLength(2);
  });

  it('移除按 handle，目录 present 从 handles 重新映射', async () => {
    const { chart } = makeChart();
    const api = createNativeIndicatorsApi({ chart });
    await api.add({ kind: 'native', type: 'moving-average' });
    api.remove('h1');
    expect(api.handles()).toEqual([]);
  });

  it('脚本添加返回给定 id，并允许同一脚本多实例', async () => {
    const { chart, handles } = makeChart();
    const api = createNativeIndicatorsApi({
      chart,
      allowScripts: true,
      addScript: (input) => {
        const handle = {
          id: input.id, title: input.title, source: input.script, visible: true,
          inputValues: () => ({}),
          remove: () => { const index = handles.indexOf(handle); if (index >= 0) handles.splice(index, 1); },
        };
        handles.push(handle);
      },
    });
    const first = await api.add({ kind: 'script', id: 'script-1', title: 'EMA', script: 'plot(close)' });
    const second = await api.add({ kind: 'script', id: 'script-2', title: 'EMA', script: 'plot(close)' });
    expect(first).toBe('script-1');
    expect(second).toBe('script-2');
    expect(api.handles()).toHaveLength(2);
  });

  it('详情页不传 addScript 时拒绝脚本', async () => {
    const { chart } = makeChart();
    const api = createNativeIndicatorsApi({ chart });
    await expect(api.add({ kind: 'script', id: 'x', title: 'x', script: 'plot(close)' }))
      .rejects.toThrow('不支持脚本指标');
  });

  it('没有图表时 supported=false 且 native 为空', async () => {
    const api = createNativeIndicatorsApi({ chart: undefined });
    expect(api.supported).toBe(false);
    await expect(api.native()).resolves.toEqual([]);
    await expect(api.add({ kind: 'native', type: 'rsi' })).rejects.toThrow('当前图表不可用');
  });
});
