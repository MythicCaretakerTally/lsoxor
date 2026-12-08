// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 港股 / 美股涨跌榜：两卡、坏榜提示与打开动作。
 *
 * @module dsh-invest-market/tests/client/modules/overseas-movers
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { OverseasMoversBoard } from '../../../src/client/components/modules/overseas-movers.tsx';
import { createLocaleSource } from '../../../src/client/i18n.ts';
import type { OpenInstrumentTarget } from '../../../src/client/types.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';
import { framesData } from '../helpers/data.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const GAINERS = [
  { code: '02800', name: '盈富基金', price: 20.1, changePct: 12.5, market: 116 },
  { code: '00700', name: '腾讯控股', price: 344, changePct: 3.2, market: 116 },
];
const LOSERS = [
  { code: '09988', name: '阿里巴巴', price: 83.35, changePct: -3.5, market: 116 },
];

/** 挂一段涨跌榜。 */
function mountBoard(options: {
  readonly rows?: unknown;
  readonly onOpenInstrument?: (target: OpenInstrumentTarget) => void;
} = {}): { view: Mounted; calls: () => number } {
  const fake = framesData({
    'market:hk-movers': options.rows ?? { gainers: GAINERS, losers: LOSERS, unavailable: [] },
  });
  const view = mount(createElement(OverseasMoversBoard, {
    sceneId: 'market:hk-movers',
    params: { limit: 10 },
    titleKey: 'section.hkMovers',
    kind: 'hk-movers',
    emptyHintKey: 'movers.hkEmpty',
    data: fake.api,
    nonce: 0,
    localeSource: createLocaleSource(),
    ...(options.onOpenInstrument === undefined ? {} : { onOpenInstrument: options.onOpenInstrument }),
    targetOf: (row: { code: string }) => ({ instrumentId: `eastmoney:hk:${row.code}`, venue: 'eastmoney.hk.stock', ticker: row.code }),
  }));
  return { view, calls: fake.calls };
}

describe('OverseasMoversBoard', () => {
  it('两卡：涨幅 / 跌幅，各画自己的行', async () => {
    const { view, calls } = mountBoard();
    mounted = view;
    await flush();
    expect(calls()).toBe(1);
    const gainers = view.query('[data-module="hk-movers-gainers"]');
    expect(gainers?.querySelectorAll('.dsh-invest-market-row')).toHaveLength(2);
    expect(gainers?.textContent).toContain('+12.50%');
    const losers = view.query('[data-module="hk-movers-losers"]');
    expect(losers?.querySelectorAll('.dsh-invest-market-row')).toHaveLength(1);
    expect(losers?.textContent).toContain('-3.50%');
  });

  it('点一行打开 quote-only 详情（eastmoney:hk:<code>）', async () => {
    const open = vi.fn();
    const { view } = mountBoard({ onOpenInstrument: open });
    mounted = view;
    await flush();
    const row = view.query('[data-module="hk-movers-gainers"] .dsh-invest-market-row.is-clickable') as HTMLElement | null;
    await flush(() => { row?.click(); });
    expect(open).toHaveBeenCalledWith(expect.objectContaining({
      instrumentId: 'eastmoney:hk:02800',
      template: 'market:quote',
      name: '盈富基金',
    }));
  });

  it('某一张榜失败时只在那张卡里说清，另一张照常', async () => {
    const { view } = mountBoard({
      rows: { gainers: GAINERS, losers: [], unavailable: ['losers'] },
    });
    mounted = view;
    await flush();
    expect(view.query('[data-module="hk-movers-gainers"]')?.textContent).toContain('盈富基金');
    expect(view.query('[data-module="hk-movers-losers"]')?.textContent).toContain('Hong Kong movers are unavailable');
  });
});
