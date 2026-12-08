// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 两组板块热点：行内热度带与打开动作。
 *
 * @module dsh-invest-market/tests/client/modules/hotspots
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { HotspotsGrid } from '../../../src/client/components/modules/hotspots.tsx';
import { DICT_EN } from '../../../src/client/i18n.ts';
import type { HotspotsPayload } from '../../../src/client/market-data.ts';
import type { OpenInstrumentTarget } from '../../../src/client/types.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** 一份两组都有内容的热点载荷（第一组带一个 15% 的异常值）。 */
const PAYLOAD: HotspotsPayload = {
  industry: [
    { code: 'BK1295', name: '其他数字媒体', changePct: 15 },
    { code: 'BK1296', name: '视频媒体', changePct: 3.75 },
    { code: 'BK1292', name: '广告媒体', changePct: 1.5 },
  ],
  concept: [
    { code: 'BK1051', name: '昨日连板', changePct: 1.17 },
    { code: 'BK1645', name: '昨日打板', changePct: -0.6 },
  ],
  unavailable: [],
};

/** 挂两组热点。 */
function mountHotspots(options: {
  value?: HotspotsPayload;
  onOpenInstrument?: (target: OpenInstrumentTarget) => void;
} = {}): Mounted {
  return mount(createElement(HotspotsGrid, {
    value: options.value ?? PAYLOAD,
    t: (key: string) => (DICT_EN as Record<string, string>)[key] ?? key,
    retry: () => undefined,
    closed: false,
    ...(options.onOpenInstrument === undefined ? {} : { onOpenInstrument: options.onOpenInstrument }),
  }));
}

describe('HotspotsGrid', () => {
  it('两列（行业 / 概念），每行都带一条热度带', () => {
    mounted = mountHotspots();
    const cards = mounted.queryAll('.dsh-invest-market-card');
    expect(cards.map((one) => one.getAttribute('data-module'))).toEqual(['industry', 'concept']);
    expect(mounted.queryAll('.dsh-invest-market-heat-bar')).toHaveLength(PAYLOAD.industry.length + PAYLOAD.concept.length);
  });

  it('热度按组内最大幅度归一，并用开方压缩（异常值不把其余压成细线）', () => {
    mounted = mountHotspots();
    const bars = mounted.queryAll('.dsh-invest-market-heat-bar') as HTMLElement[];
    // 第一个 15% 是组内最大 → 100%。
    expect(bars[0]?.style.width).toBe('100%');
    // 第二个 3.75% → sqrt(0.25) = 50%，而不是线性的 25%。
    expect(bars[1]?.style.width).toBe('50%');
    expect(parseFloat(bars[2]?.style.width ?? '')).toBeCloseTo(Math.sqrt(0.1) * 100, 3);
  });

  it('下跌板块的热度带用跌色', () => {
    mounted = mountHotspots();
    const downs = mounted.queryAll('.dsh-invest-market-heat-bar.is-down');
    expect(downs.length).toBe(1);
  });

  it('点可点的板块行打开 board 模板', async () => {
    const open = vi.fn();
    mounted = mountHotspots({ onOpenInstrument: open });
    const rows = mounted.queryAll('.dsh-invest-market-row.is-clickable') as HTMLElement[];
    expect(rows.length).toBeGreaterThan(0);
    await flush(() => { rows[0]?.click(); });
    expect(open).toHaveBeenCalledWith(expect.objectContaining({
      template: 'market:board',
      assetClass: 'index',
    }));
  });

  it('没有打开动作时行不可点（旧宿主）', () => {
    mounted = mountHotspots();
    expect(mounted.queryAll('.dsh-invest-market-row.is-clickable')).toHaveLength(0);
  });

  it('一组声明不可用时只坏那一组，另外一组照常', () => {
    mounted = mountHotspots({ value: { ...PAYLOAD, unavailable: ['concept'] } });
    const concept = mounted.queryAll('.dsh-invest-market-card')
      .find((one) => one.getAttribute('data-module') === 'concept');
    const industry = mounted.queryAll('.dsh-invest-market-card')
      .find((one) => one.getAttribute('data-module') === 'industry');
    expect(concept?.textContent).toContain(DICT_EN['state.error']);
    expect(industry?.querySelectorAll('.dsh-invest-market-row').length).toBe(PAYLOAD.industry.length);
  });

  it('空组给空态', () => {
    mounted = mountHotspots({ value: { ...PAYLOAD, industry: [] } });
    const industry = mounted.queryAll('.dsh-invest-market-card')
      .find((one) => one.getAttribute('data-module') === 'industry');
    expect(industry?.textContent).toContain(DICT_EN['state.empty']);
  });
});
