// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 热门板块榜：涨幅、领涨股/净流入与打开动作。
 *
 * @module dsh-invest-market/tests/client/modules/hot-sectors
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { HotSectorList } from '../../../src/client/components/modules/hot-sectors.tsx';
import { DICT_EN } from '../../../src/client/i18n.ts';
import type { HotSectorsPayload } from '../../../src/client/market-data.ts';
import type { OpenInstrumentTarget } from '../../../src/client/types.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** 三行：带领涨股、带净流入、两者都没有。 */
const VALUE: HotSectorsPayload = {
  rows: [
    { code: 'BK0475', name: '银行', changePct: 2.4, leader: '招商银行', inflow: 1_200_000_000 },
    { code: 'BK0447', name: '半导体', changePct: 1.8, inflow: 860_000_000 },
    { code: 'BK0737', name: '煤炭', changePct: -0.6 },
  ],
};

/** 挂一块热门板块榜。 */
function mountSectors(options: {
  readonly value?: HotSectorsPayload;
  readonly onOpenInstrument?: (target: OpenInstrumentTarget) => void;
} = {}): Mounted {
  return mount(createElement(HotSectorList, {
    value: options.value ?? VALUE,
    t: (key: string) => (DICT_EN as Record<string, string>)[key] ?? key,
    locale: 'en',
    closed: false,
    ...(options.onOpenInstrument === undefined ? {} : { onOpenInstrument: options.onOpenInstrument }),
  }));
}

describe('HotSectorList', () => {
  it('涨幅是主值，次要值优先领涨股、没有就退到主力净流入', () => {
    mounted = mountSectors();
    const rows = mounted.queryAll('.dsh-invest-market-row');
    expect(rows).toHaveLength(3);
    expect(rows[0]?.querySelector('.dsh-invest-market-primary')?.textContent).toBe('+2.40%');
    expect(rows[0]?.querySelector('.dsh-invest-market-secondary')?.textContent).toBe('招商银行');
    // 没有领涨股时显示净流入。
    expect(rows[1]?.querySelector('.dsh-invest-market-secondary')?.textContent).toBe('860.00M');
    // 两者都没有时不留空占位。
    expect(rows[2]?.querySelector('.dsh-invest-market-secondary')).toBeNull();
    expect(rows[2]?.querySelector('.dsh-invest-market-primary')?.classList.contains('is-down')).toBe(true);
  });

  it('点板块行打开 board 模板', async () => {
    const open = vi.fn();
    mounted = mountSectors({ onOpenInstrument: open });
    const row = mounted.query('.dsh-invest-market-row.is-clickable') as HTMLElement | null;
    await flush(() => { row?.click(); });
    expect(open).toHaveBeenCalledWith(expect.objectContaining({
      template: 'market:board',
    }));
  });

  it('没有打开动作时行不可点', () => {
    mounted = mountSectors();
    expect(mounted.queryAll('.dsh-invest-market-row.is-clickable')).toHaveLength(0);
  });

  it('空载荷给空态', () => {
    mounted = mountSectors({ value: { rows: [] } });
    expect(mounted.text()).toContain(DICT_EN['state.empty']);
  });
});
