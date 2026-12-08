// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 两融卡：融资余额、融券余额缺省留空、点行切标的。
 *
 * @module dsh-invest-market/tests/client/modules/margin
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { MarginBoard } from '../../../src/client/components/modules/margin.tsx';
import { DICT_EN, interpolate } from '../../../src/client/i18n.ts';
import type { MarginPayload } from '../../../src/shared/margin-scene.ts';
import type { OpenInstrumentTarget } from '../../../src/client/types.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const VALUE: MarginPayload = {
  date: '2026-12-03',
  rows: [
    { ticker: '600519', name: '贵州茅台', marginBalance: 12_000_000_000, shortBalance: 15_000_000 },
    { ticker: '600000', name: '浦发银行', marginBalance: 5_000_000_000 },
  ],
};

function mountMargin(options: {
  readonly value?: MarginPayload;
  readonly onOpenInstrument?: (target: OpenInstrumentTarget) => void;
} = {}): Mounted {
  return mount(createElement(MarginBoard, {
    value: options.value ?? VALUE,
    t: (key: string, params?: Record<string, string | number>) =>
      interpolate((DICT_EN as Record<string, string>)[key] ?? key, params),
    locale: 'en',
    closed: false,
    ...(options.onOpenInstrument === undefined ? {} : { onOpenInstrument: options.onOpenInstrument }),
  }));
}

describe('MarginBoard', () => {
  it('融资余额按档显示；融券缺失留空', () => {
    mounted = mountMargin();
    const text = mounted.text();
    expect(text).toContain('12.00B');
    expect(text).toContain('5.00B');
    expect(text).toContain('2026-12-03');
    expect(text).toContain('short —');
    expect(text).toContain('short 15.00M');
  });

  it('空表给空态', () => {
    mounted = mountMargin({ value: { date: '2026-12-03', rows: [] } });
    expect(mounted.text()).toContain(DICT_EN['state.empty']);
  });

  it('点 6 位代码切标的', async () => {
    const open = vi.fn();
    mounted = mountMargin({ onOpenInstrument: open });
    const first = mounted.query('.dsh-invest-market-limit-up-row') as HTMLElement | null;
    await flush(() => { first?.click(); });
    expect(open).toHaveBeenCalledWith({ venue: 'tencent', ticker: '600519', template: 'stock', name: '贵州茅台' });
  });
});
