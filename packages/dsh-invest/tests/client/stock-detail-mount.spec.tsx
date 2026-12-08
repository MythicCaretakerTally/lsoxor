import { describe, expect, test, vi } from 'vitest';
import { act } from 'react';
import { mountStockDetailPanel, type StockDetailChart } from '../../src/client/chart/stock-detail-panel.ts';
import { setCurrentInvestService } from '../../src/client/invest/current.ts';
import type { InstrumentDetailFace, InstrumentDetailInstance } from '../../src/client/instrument/types.ts';

function fakeChart(symbol = 'TENCENT:600519'): StockDetailChart {
  return {
    symbol,
    on: vi.fn(() => () => {}),
    renderer: {
      get: (key: string) => (key === 'upColor' ? '#0ecb81' : '#f6465d'),
      onConfigChanged: vi.fn(() => () => {}),
    },
  };
}

function fakeFace(): { face: InstrumentDetailFace; instance: InstrumentDetailInstance; controller: Record<string, ReturnType<typeof vi.fn>> } {
  const controller = {
    setTarget: vi.fn(),
    setColors: vi.fn(),
    setEnvironmentVisible: vi.fn(),
    refresh: vi.fn(),
    dispose: vi.fn(),
  };
  const instance = {
    id: 'dock',
    controller,
    View: () => null,
    mount: vi.fn((host: HTMLElement) => {
      const marker = document.createElement('div');
      marker.dataset['testid'] = 'dock-marker';
      host.append(marker);
      return () => { marker.remove(); };
    }),
    dispose: vi.fn(),
  } as unknown as InstrumentDetailInstance;
  return { face: { create: vi.fn(() => instance) } as unknown as InstrumentDetailFace, instance, controller };
}

describe('mountStockDetailPanel', () => {
  test('核心详情面：dock 模板、headerSlot、可见性与 destroy', () => {
    const panel = document.createElement('div');
    panel.className = 'vela-panel';
    const body = document.createElement('div');
    panel.append(body);
    document.body.append(panel);
    const headerSlot = document.createElement('div');
    panel.append(headerSlot);
    const { face, instance, controller } = fakeFace();
    setCurrentInvestService({ instrumentDetail: face } as never);
    try {
      let handle!: ReturnType<typeof mountStockDetailPanel>;
      act(() => {
        handle = mountStockDetailPanel({ chart: fakeChart(), body, header: { slot: headerSlot, setTitle: vi.fn() } });
      });
      expect(face.create).toHaveBeenCalledWith(expect.objectContaining({ variant: 'dock', headerSlot }));
      expect(body.querySelector('[data-testid="dock-marker"]')).not.toBeNull();
      act(() => { handle.onOpen(); });
      expect(controller.refresh).toHaveBeenCalled();
      act(() => { handle.onChart(fakeChart('TENCENT:000001')); });
      expect(controller.setTarget).toHaveBeenLastCalledWith({ venue: 'tencent', ticker: '000001' });
      act(() => { handle.destroy(); });
      expect(instance.dispose).toHaveBeenCalled();
      expect(panel.classList.contains('dsh-invest-stock-detail-panel')).toBe(false);
    } finally {
      setCurrentInvestService(undefined);
      document.body.replaceChildren();
    }
  });

  test('没有详情面时不挂任何东西，句柄全部可调用', () => {
    setCurrentInvestService(undefined);
    const body = document.createElement('div');
    const headerSlot = document.createElement('div');
    const handle = mountStockDetailPanel({ chart: fakeChart(), body, header: { slot: headerSlot, setTitle: vi.fn() } });
    expect(body.childElementCount).toBe(0);
    expect(() => { handle.onChart(fakeChart()); handle.onOpen(); handle.destroy(); }).not.toThrow();
  });
});
