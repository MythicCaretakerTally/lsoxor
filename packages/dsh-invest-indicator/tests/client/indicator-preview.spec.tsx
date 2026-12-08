// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 详情样例：8 种画法、固定数据、不请求行情。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { flush, mount } from './helpers/kit.ts';
import { IndicatorPreview, previewKindOf } from '../../src/client/picker/preview.tsx';
import type { LibraryEntry, NativeEntry } from '../../src/client/picker/types.ts';

const native = (type: string, family: NativeEntry['family'], overlay: boolean): NativeEntry => ({
  kind: 'native', source: 'native', id: `native:${type}`, type, title: type,
  family, overlay, supported: true, multiInstance: true, presentCount: 0,
});

const script = (key: string, family: LibraryEntry['family'], overlay: boolean): LibraryEntry => ({
  kind: 'script', source: 'official', id: key, sourceId: 's', sourceSlug: 'official',
  sourceName: '官方', externalKey: key, title: key, nameZh: key, family, overlay,
  description: '', descriptionZh: '', descriptionEn: '', version: '1.0.0',
  sourceHash: 'a'.repeat(64), updatedAt: '', plots: [], presentCount: 0,
});

afterEach(() => { document.body.innerHTML = ''; vi.unstubAllGlobals(); });

describe('指标样例', () => {
  it('原生 8 种画法都能选到', () => {
    expect(previewKindOf(native('vwap', 'volume', true))).toBe('overlay-line');
    expect(previewKindOf(native('moving-average', 'trend', true))).toBe('overlay-multi');
    expect(previewKindOf(native('bollinger-bands', 'channel', true))).toBe('overlay-bands');
    expect(previewKindOf(native('parabolic-sar', 'trend', true))).toBe('overlay-dots');
    expect(previewKindOf(native('average-true-range', 'volatility', false))).toBe('subchart-line');
    expect(previewKindOf(native('rsi', 'momentum', false))).toBe('oscillator');
    expect(previewKindOf(native('macd', 'momentum', false))).toBe('macd');
    expect(previewKindOf(native('volume', 'volume', false))).toBe('volume');
  });

  it('脚本按 key 关键字选画法', () => {
    expect(previewKindOf(script('momentum/macd', 'momentum', false))).toBe('macd');
    expect(previewKindOf(script('momentum/rsi', 'momentum', false))).toBe('oscillator');
    expect(previewKindOf(script('channels/bbands', 'channel', true))).toBe('overlay-bands');
    expect(previewKindOf(script('volatility/atr', 'volatility', false))).toBe('subchart-line');
    expect(previewKindOf(script('volume/obv', 'volume', false))).toBe('volume');
  });

  it('渲染 SVG 与「样例」标签，不请求行情', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const view = mount(createElement(IndicatorPreview, {
      entry: native('bollinger-bands', 'channel', true), label: '样例',
    }));
    await flush(() => {});
    const preview = document.querySelector('.dsh-invest-indicator-preview');
    expect(preview?.getAttribute('data-preview-kind')).toBe('overlay-bands');
    expect(document.querySelector('.dsh-invest-indicator-preview-label')?.textContent).toBe('样例');
    expect(document.querySelectorAll('.dsh-invest-indicator-preview svg *').length).toBeGreaterThan(4);
    expect(fetchMock).not.toHaveBeenCalled();
    view.unmount();
  });
});
