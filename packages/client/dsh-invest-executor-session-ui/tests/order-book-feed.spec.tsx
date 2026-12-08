import { expect, it, vi } from 'vitest';
import { useOrderBook, useOrderBookFeed, type OrderBookLevel } from 'dsh-invest-executor-ui';
import { flush, mount } from './helpers.ts';

function Probe({ loadBook, subscribeBook }: {
  loadBook?: (venue: string, instrument: string, market: string) => Promise<readonly OrderBookLevel[]>;
  subscribeBook?: (venue: string, instrument: string, market: string, onLevels: (levels: readonly OrderBookLevel[]) => void) => () => void;
}) {
  const levels = useOrderBook({ venue: 'binance', instrument: 'BTCUSDT', market: 'linear-usdt', ...(loadBook === undefined ? {} : { loadBook }), ...(subscribeBook === undefined ? {} : { subscribeBook }) });
  return <div data-probe>{levels.map((level) => level.price).join(',')}</div>;
}

it('loads the first book, applies the live subscription, and unsubscribes', async () => {
  const off = vi.fn();
  let push: ((levels: readonly OrderBookLevel[]) => void) | undefined;
  const loadBook = vi.fn(async () => [{ price: '100', qty: '1', side: 'bid' as const }]);
  const subscribeBook = vi.fn((_venue: string, _instrument: string, _market: string, onLevels: (levels: readonly OrderBookLevel[]) => void) => {
    push = onLevels;
    return off;
  });
  const view = mount(<Probe loadBook={loadBook} subscribeBook={subscribeBook} />);
  await flush(async () => { await Promise.resolve(); });
  expect(view.query('[data-probe]')?.textContent).toBe('100');
  await flush(() => push!([{ price: '101', qty: '2', side: 'bid' }]));
  expect(view.query('[data-probe]')?.textContent).toBe('101');
  view.unmount();
  expect(off).toHaveBeenCalledTimes(1);
});

function MarketProbe({ market, loadBook }: {
  readonly market: string;
  loadBook: (venue: string, instrument: string, market: string) => Promise<readonly OrderBookLevel[]>;
}) {
  useOrderBookFeed({ venue: 'binance', instrument: 'BTCUSDT', market, loadBook });
  return <div data-probe />;
}

it('forwards the structured market into the loader', async () => {
  const loadBook = vi.fn(async () => [] as readonly OrderBookLevel[]);
  const view = mount(<MarketProbe market="linear-usdt" loadBook={loadBook} />);
  await flush(async () => { await Promise.resolve(); });
  expect(loadBook).toHaveBeenCalledWith('binance', 'BTCUSDT', 'linear-usdt');
  view.unmount();
});

function FeedProbe({ loadBook, subscribeBook }: {
  loadBook?: (venue: string, instrument: string, market: string) => Promise<readonly OrderBookLevel[]>;
  subscribeBook?: (venue: string, instrument: string, market: string, onLevels: (levels: readonly OrderBookLevel[]) => void) => () => void;
}) {
  const book = useOrderBookFeed({ venue: 'binance', instrument: 'BTCUSDT', market: 'linear-usdt', ...(loadBook === undefined ? {} : { loadBook }), ...(subscribeBook === undefined ? {} : { subscribeBook }) });
  return <div data-probe data-loading={book.loading ? 'yes' : 'no'}>{book.levels.map((level) => level.price).join(',')}</div>;
}

it('reports loading until the first book answers, then stops', async () => {
  let push: ((levels: readonly OrderBookLevel[]) => void) | undefined;
  const loadBook = vi.fn(() => new Promise<readonly OrderBookLevel[]>(() => {}));
  const subscribeBook = vi.fn((_venue: string, _instrument: string, _market: string, onLevels: (levels: readonly OrderBookLevel[]) => void) => {
    push = onLevels;
    return () => {};
  });
  const view = mount(<FeedProbe loadBook={loadBook} subscribeBook={subscribeBook} />);
  expect(view.query('[data-probe]')?.getAttribute('data-loading')).toBe('yes');
  await flush(() => push!([{ price: '101', qty: '2', side: 'bid' }]));
  expect(view.query('[data-probe]')?.getAttribute('data-loading')).toBe('no');
  expect(view.query('[data-probe]')?.textContent).toBe('101');
  view.unmount();
});

it('stops loading when the first snapshot is empty, and when there is nothing to wait for', async () => {
  const empty = mount(<FeedProbe loadBook={async () => []} subscribeBook={() => () => {}} />);
  await flush(async () => { await Promise.resolve(); });
  expect(empty.query('[data-probe]')?.getAttribute('data-loading')).toBe('no');
  empty.unmount();

  const bare = mount(<FeedProbe />);
  await flush(async () => { await Promise.resolve(); });
  expect(bare.query('[data-probe]')?.getAttribute('data-loading')).toBe('no');
  bare.unmount();
});

it('does not let a late HTTP first paint overwrite a live snapshot', async () => {
  let resolveLoad: ((levels: readonly OrderBookLevel[]) => void) | undefined;
  let push: ((levels: readonly OrderBookLevel[]) => void) | undefined;
  const loadBook = vi.fn(() => new Promise<readonly OrderBookLevel[]>((resolve) => { resolveLoad = resolve; }));
  const subscribeBook = vi.fn((_venue: string, _instrument: string, _market: string, onLevels: (levels: readonly OrderBookLevel[]) => void) => {
    push = onLevels;
    return () => {};
  });
  const view = mount(<Probe loadBook={loadBook} subscribeBook={subscribeBook} />);
  await flush(async () => { await Promise.resolve(); });
  await flush(() => push!([{ price: '101', qty: '2', side: 'bid' }]));
  await flush(async () => {
    resolveLoad!([{ price: '99', qty: '3', side: 'bid' }]);
    await Promise.resolve();
  });
  expect(view.query('[data-probe]')?.textContent).toBe('101');
  view.unmount();
});
