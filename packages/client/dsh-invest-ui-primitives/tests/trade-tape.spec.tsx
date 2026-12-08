// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TradeTape, type TradeTapeFormat, type TradeTapeRow } from '../src/trade-tape.tsx';
import { flush, mount } from './helpers/render.tsx';

const format: TradeTapeFormat = {
  time: (value) => `t${value}`,
  price: (value) => value.toFixed(2),
  size: (value) => String(value),
};

const COLUMNS = { time: 'Time', price: 'Price', size: 'Size' };
const TEST_IDS = { count: 'count', row: 'trade', columns: 'columns' };

const ROWS: readonly TradeTapeRow[] = [
  { id: 'b', timestamp: 2, price: 10.02, size: 5, side: 'buy' },
  { id: 'a', timestamp: 1, price: 10.01, size: 3, side: 'sell' },
];

afterEach(() => { vi.useRealTimers(); });

describe('TradeTape', () => {
  it('draws title/count/columns and rows newest first with side colour', async () => {
    const view = mount(
      <TradeTape
        rows={ROWS}
        columns={COLUMNS}
        title="Trades"
        count={ROWS.length}
        format={format}
        buyColor="red"
        sellColor="green"
        testIds={TEST_IDS}
      />,
    );
    await flush(() => {});
    expect(view.text()).toContain('Trades');
    expect(view.query('[data-testid="count"]')?.textContent).toBe('2');
    expect(view.query('[data-testid="columns"]')?.textContent).toBe('TimePriceSize');
    const rows = view.queryAll('[data-testid="trade"]');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toBe('t210.025');
    expect(rows[1]?.textContent).toBe('t110.013');
    expect(rows[0]?.getAttribute('data-side')).toBe('buy');
    expect((rows[0]?.querySelector('.dsh-invest-ui-tape-price') as HTMLElement).style.color).toBe('red');
    expect((rows[1]?.querySelector('.dsh-invest-ui-tape-price') as HTMLElement).style.color).toBe('green');
    view.unmount();
  });

  it('shows the empty slot and only formats the new row', async () => {
    const price = vi.fn(format.price);
    const ordered: TradeTapeFormat = { ...format, price };
    const view = mount(
      <TradeTape
        rows={ROWS}
        columns={COLUMNS}
        title="Trades"
        count={ROWS.length}
        format={ordered}
        testIds={TEST_IDS}
      />,
    );
    await flush(() => {});
    const second = view.queryAll('[data-testid="trade"]')[1];
    price.mockClear();

    // 故意重建已有行的对象：memo 只按基本类型比较，不能因此让 60 行全部重渲染。
    const next: readonly TradeTapeRow[] = [
      { id: 'c', timestamp: 3, price: 10.03, size: 7, side: 'buy' },
      ...ROWS.map((row) => ({ ...row })),
    ];
    view.rerender(
      <TradeTape rows={next} columns={COLUMNS} title="Trades" count={next.length} format={ordered} testIds={TEST_IDS} />,
    );
    await flush(() => {});
    expect(price.mock.calls.length).toBe(1);
    expect(view.queryAll('[data-testid="trade"]')[2]).toBe(second);
    view.unmount();

    const empty = mount(
      <TradeTape rows={[]} columns={COLUMNS} title="Trades" count={0} format={format} empty="No trades" />,
    );
    await flush(() => {});
    expect(empty.text()).toContain('No trades');
    empty.unmount();
  });
});
