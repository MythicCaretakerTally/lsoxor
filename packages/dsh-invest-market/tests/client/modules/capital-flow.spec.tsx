// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 主力资金榜：金额方向、净占比与打开动作。
 *
 * @module dsh-invest-market/tests/client/modules/capital-flow
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { CapitalFlowList } from '../../../src/client/components/modules/capital-flow.tsx';
import { DICT_EN } from '../../../src/client/i18n.ts';
import type { CapitalFlowPayload } from '../../../src/client/market-data.ts';
import type { OpenInstrumentTarget } from '../../../src/client/types.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** 两行：一进一出。 */
const VALUE: CapitalFlowPayload = {
  rows: [
    { ticker: '300502', name: '新易盛', price: 59.16, changePct: -4.93, mainNet: 1_020_000_000, mainPct: 12.5 },
    { ticker: '688825', name: '长鑫科技', price: 30, changePct: 3.2, mainNet: -680_000_000, mainPct: -8.1 },
  ],
};

/** 挂一块资金榜。 */
function mountFlow(options: {
  readonly value?: CapitalFlowPayload;
  readonly onOpenInstrument?: (target: OpenInstrumentTarget) => void;
} = {}): Mounted {
  return mount(createElement(CapitalFlowList, {
    value: options.value ?? VALUE,
    t: (key: string, params?: Record<string, string | number>) =>
      (DICT_EN as Record<string, string>)[key]?.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? '')) ?? key,
    locale: 'en',
    closed: false,
    ...(options.onOpenInstrument === undefined ? {} : { onOpenInstrument: options.onOpenInstrument }),
  }));
}

describe('CapitalFlowList', () => {
  it('金额按净流入方向上色，净占比作为次要值自己带颜色', () => {
    mounted = mountFlow();
    const rows = mounted.queryAll('.dsh-invest-market-row');
    expect(rows).toHaveLength(2);
    const inflow = rows[0]!;
    expect(inflow.querySelector('.dsh-invest-market-name')?.textContent).toBe('新易盛');
    expect(inflow.querySelector('.dsh-invest-market-primary')?.textContent).toBe('1.02B');
    expect(inflow.querySelector('.dsh-invest-market-primary')?.classList.contains('is-up')).toBe(true);
    // 这只票当天下跌，但主力是净流入：次要值（净占比）跟着金额走。
    expect(inflow.querySelector('.dsh-invest-market-secondary')?.textContent).toBe('+12.50%');
    const outflow = rows[1]!;
    expect(outflow.querySelector('.dsh-invest-market-primary')?.classList.contains('is-down')).toBe(true);
    expect(outflow.querySelector('.dsh-invest-market-secondary')?.classList.contains('is-down')).toBe(true);
  });

  it('6 位代码的行可点开个股详情', async () => {
    const open = vi.fn();
    mounted = mountFlow({ onOpenInstrument: open });
    const row = mounted.query('.dsh-invest-market-row.is-clickable') as HTMLElement | null;
    expect(row).not.toBeNull();
    await flush(() => { row?.click(); });
    expect(open).toHaveBeenCalledWith(expect.objectContaining({
      template: 'stock',
      name: '新易盛',
    }));
  });

  it('没有打开动作时行不可点（旧宿主）', () => {
    mounted = mountFlow();
    expect(mounted.queryAll('.dsh-invest-market-row.is-clickable')).toHaveLength(0);
  });

  it('空载荷给空态', () => {
    mounted = mountFlow({ value: { rows: [] } });
    expect(mounted.text()).toContain(DICT_EN['state.empty']);
    expect(mounted.query('.dsh-invest-market-row')).toBeNull();
  });
});
