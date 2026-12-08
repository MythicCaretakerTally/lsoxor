// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 板块热力：按涨跌幅排序、四档着色、点击开板块。
 *
 * @module dsh-invest-market/tests/client/modules/sector-heat
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { SectorHeatmap } from '../../../src/client/components/modules/sector-heat.tsx';
import { DICT_EN } from '../../../src/client/i18n.ts';
import type { BoardFlowPayload } from '../../../src/client/market-data.ts';
import type { OpenInstrumentTarget } from '../../../src/client/types.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** 四行：强涨、弱涨、平、跌。 */
const VALUE: BoardFlowPayload = {
  boardType: 'industry',
  period: 'today',
  rows: [
    { code: 'BK0475', name: '银行', changePct: 0.4, mainNet: 1_200_000_000 },
    { code: 'BK1295', name: '数字媒体', changePct: 3.2, mainNet: 3_000_000_000 },
    { code: 'BK0428', name: '电力', changePct: 0, mainNet: 0 },
    { code: 'BK0737', name: '半导体', changePct: -1.6, mainNet: -300_000_000 },
  ],
};

/** 挂一块热力。 */
function mountHeat(options: {
  readonly value?: BoardFlowPayload;
  readonly onOpen?: (target: OpenInstrumentTarget) => void;
} = {}): Mounted {
  return mount(createElement(SectorHeatmap, {
    value: options.value ?? VALUE,
    t: (key: string) => (DICT_EN as Record<string, string>)[key] ?? key,
    locale: 'en',
    closed: false,
    ...(options.onOpen === undefined ? {} : { onOpenInstrument: options.onOpen }),
  }));
}

describe('SectorHeatmap', () => {
  it('按涨跌幅降序铺格子，涨跌幅与净额都可读', () => {
    mounted = mountHeat();
    const cells = mounted.queryAll('.dsh-invest-market-heat-cell');
    expect(cells.map((one) => one.getAttribute('data-board'))).toEqual([
      'BK1295', 'BK0475', 'BK0428', 'BK0737',
    ]);
    expect(cells[0]?.textContent).toContain('数字媒体');
    expect(cells[0]?.textContent).toContain('+3.20%');
    expect(cells[0]?.textContent).toContain('3.00B');
    expect(cells[3]?.textContent).toContain('-1.60%');
  });

  it('颜色按组内最大幅度分四档，方向各自一边', () => {
    mounted = mountHeat();
    const cells = mounted.queryAll('.dsh-invest-market-heat-cell');
    expect(cells[0]?.className).toContain('is-up-4');
    expect(cells[1]?.className).toContain('is-up-2');
    expect(cells[2]?.className).toContain('is-flat');
    expect(cells[3]?.className).toContain('is-down-3');
  });

  it('点一格按结构化目标打开板块详情', async () => {
    const onOpen = vi.fn();
    mounted = mountHeat({ onOpen });
    const cells = mounted.queryAll('.dsh-invest-market-heat-cell.is-clickable') as HTMLElement[];
    await flush(() => { cells[0]?.click(); });
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({
      venue: 'eastmoney.board',
      ticker: 'BK1295',
      template: 'market:board',
      name: '数字媒体',
    }));
  });

  it('全是缺涨跌幅的行时给空态', () => {
    mounted = mountHeat({
      value: { boardType: 'industry', period: 'today', rows: [{ code: 'BK0475', name: '银行' }] },
    });
    expect(mounted.text()).toContain(DICT_EN['state.empty']);
  });
});
