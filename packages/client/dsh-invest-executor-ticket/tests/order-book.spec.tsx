// free signals: https://194-242-56-10.sslip.io/m/gh
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { OrderBook, TICKET_CSS, ensureTicketStyles, type OrderBookLevel } from '../src/index.ts';
import { OrderFormTicket } from '../src/OrderFormTicket.tsx';
import { formTicketProps, mount } from './helpers.ts';

function tenLevels(): OrderBookLevel[] {
  const ask = Array.from({ length: 5 }, (_, i) => ({ price: `${68425 + i}.0`, qty: `${0.1 + i / 100}`, side: 'ask' as const }));
  const bid = Array.from({ length: 5 }, (_, i) => ({ price: `${68420 - i}.0`, qty: `${0.2 + i / 100}`, side: 'bid' as const }));
  return [...ask, ...bid];
}

it('caps each side at five rows and keeps asks above bids', () => {
  const html = renderToStaticMarkup(<OrderBook levels={tenLevels()} priceUnit="CNY" quantityUnit="手" />);
  expect((html.match(/data-ob-row/g) ?? []).length).toBe(10);
  expect(html.indexOf('data-ob-asks')).toBeLessThan(html.indexOf('data-ob-bids'));
  expect(html).toContain('手');
  expect(html).toContain('data-ob-foot');
  expect(html).toMatch(/买 \d+%/);
});

it('formats prices with the same digits and draws the buy/sell share bar', () => {
  const html = renderToStaticMarkup(
    <OrderBook levels={tenLevels()} priceUnit="USDT" quantityUnit="BTC" instrument="BTC/USDT" />,
  );
  expect(html).toContain('68,425.0');
  expect(html).toContain('价差 5.0');
  expect(html).toContain('BTC/USDT · USDT');
  expect(html).toContain('dsh-invest-ticket-ob-foot-bar');
  expect(html).toMatch(/width:\s*\d+%/);
});

it('stacks asks worst-to-best towards the mid and bids best-first, whatever order the source sends', () => {
  const html = renderToStaticMarkup(<OrderBook levels={tenLevels()} priceUnit="USDT" instrument="BTC/USDT" />);
  const worstAsk = html.indexOf('68,429.0');
  const bestAsk = html.indexOf('68,425.0');
  const mid = html.indexOf('68,422.5');
  const bestBid = html.indexOf('68,420.0');
  expect(worstAsk).toBeGreaterThan(-1);
  expect(worstAsk).toBeLessThan(bestAsk);
  expect(bestAsk).toBeLessThan(mid);
  expect(mid).toBeLessThan(bestBid);
  expect(html.indexOf('68,416.0')).toBeGreaterThan(bestBid);
});

it('never invents a price for an empty book', () => {
  const html = renderToStaticMarkup(<OrderBook levels={[]} priceUnit="CNY" />);
  expect(html).toContain('暂无盘口');
  expect(html).not.toMatch(/\d+\.\d{2}/);
});

it('reads as loading, not as an empty book, while the first frame is on its way', () => {
  const html = renderToStaticMarkup(<OrderBook levels={[]} priceUnit="CNY" loading />);
  expect(html).toContain('正在读取盘口');
  expect(html).not.toContain('暂无盘口');
});

it('shows the loading book while the first frame is on its way', () => {
  const view = mount(<OrderFormTicket {...formTicketProps({ market: 'stock', book: [], loadBook: () => new Promise(() => {}) })} />);
  expect(view.query('[data-ticket-book]')?.textContent).toContain('正在读取盘口');
  expect(view.query('[data-ob-empty]')).toBeNull();
  expect(view.query('[data-ticket]')?.getAttribute('data-book')).toBe('loading');
  view.unmount();
});

it('subscribes with the executor market and unsubscribes on unmount', async () => {
  let push: ((levels: readonly OrderBookLevel[]) => void) | undefined;
  const off = vi.fn();
  const subscribeBook = vi.fn((_venue: string, _instrument: string, _market: string, onLevels: (levels: readonly OrderBookLevel[]) => void) => {
    push = onLevels;
    return off;
  });
  const view = mount(<OrderFormTicket {...formTicketProps({ market: 'stock', subscribeBook })} />);
  await act(async () => { await Promise.resolve(); });
  expect(subscribeBook).toHaveBeenCalledWith('test', '600519', 'stock', expect.any(Function));
  act(() => push!(tenLevels()));
  expect(view.query('[data-ticket-book]')?.textContent).toContain('68,425.0');
  view.unmount();
  expect(off).toHaveBeenCalledTimes(1);
});

it('does not render a book panel when the caller offers no book seam at all', () => {
  const html = renderToStaticMarkup(<OrderFormTicket {...formTicketProps()} />);
  expect(html).not.toContain('data-ticket-book');
});

it('does not refetch when only the loader identity changes', async () => {
  const first = vi.fn(async () => tenLevels());
  const second = vi.fn(async () => tenLevels());
  const view = mount(<OrderFormTicket {...formTicketProps({ market: 'stock', loadBook: first })} />);
  await act(async () => { await Promise.resolve(); });
  expect(first).toHaveBeenCalledTimes(1);
  const draft = view.query('[data-ticket-qty]');
  view.rerender(<OrderFormTicket {...formTicketProps({ market: 'stock', loadBook: second })} />);
  await act(async () => { await Promise.resolve(); });
  expect(second).not.toHaveBeenCalled();
  expect(view.query('[data-ticket-book]')).not.toBeNull();
  expect(draft).not.toBeNull();
  view.unmount();
});

it('keeps the last book across remounts so it never flashes empty during the refetch', async () => {
  const loadBook = vi.fn(async () => tenLevels());
  const first = mount(<OrderFormTicket {...formTicketProps({ market: 'stock', loadBook })} />);
  await act(async () => { await Promise.resolve(); });
  expect(first.query('[data-ticket-book]')).not.toBeNull();
  first.unmount();
  const second = mount(<OrderFormTicket {...formTicketProps({ market: 'stock', loadBook: () => new Promise(() => {}) })} />);
  expect(second.query('[data-ticket-book]')).not.toBeNull();
  second.unmount();
});

it('places the book after the submit block in DOM order', () => {
  const html = renderToStaticMarkup(
    <OrderFormTicket {...formTicketProps({ draft: { qty: '100', price: '10' }, book: tenLevels(), market: 'stock' })} />,
  );
  expect(html.indexOf('data-ticket-submit')).toBeLessThan(html.indexOf('data-ticket-book'));
});

it('scopes every selector and injects the stylesheet once', () => {
  const scopedCss = TICKET_CSS.replace(/@keyframes[^{]*\{[\s\S]*?\n\}/g, '');
  for (const selector of scopedCss.matchAll(/(^|\})\s*([^@{}][^{}]*)\{/g)) {
    for (const part of (selector[2] ?? '').split(',')) {
      const trimmed = part.trim();
      if (trimmed === '' || trimmed.startsWith('@')) continue;
      expect(trimmed.startsWith('.dsh-invest-ticket')).toBe(true);
    }
  }
  expect(TICKET_CSS).toContain('@container');
  expect(TICKET_CSS).not.toContain('@media (max-width');
  ensureTicketStyles(document);
  ensureTicketStyles(document);
  expect(document.querySelectorAll('style[data-dsh-invest-executor="ticket"]')).toHaveLength(1);
});

it('updates prices in place and highlights the changed cell without remounting', async () => {
  const levels = tenLevels();
  const view = mount(<OrderBook levels={levels} priceUnit="USDT" quantityUnit="BTC" instrument="BTC/USDT" />);
  const before = view.query('[data-ob-price]')!;
  const changed = levels.map((level) => level.side === 'ask' && level.price === '68429.0' ? { ...level, price: '68430.0' } : level);
  await act(async () => { view.rerender(<OrderBook levels={changed} priceUnit="USDT" quantityUnit="BTC" instrument="BTC/USDT" />); });
  const after = view.query('[data-ob-price]')!;
  expect(after).toBe(before);
  expect(after.textContent).toContain('68,430.0');
  expect(after.hasAttribute('data-tick')).toBe(true);
  view.unmount();
});

it('does not let a late HTTP first paint overwrite a live snapshot', async () => {
  let resolveLoad: ((levels: readonly OrderBookLevel[]) => void) | undefined;
  let push: ((levels: readonly OrderBookLevel[]) => void) | undefined;
  const loadBook = vi.fn(() => new Promise<readonly OrderBookLevel[]>((resolve) => { resolveLoad = resolve; }));
  const subscribeBook = vi.fn((_venue: string, _instrument: string, _market: string, onLevels: (levels: readonly OrderBookLevel[]) => void) => {
    push = onLevels;
    return () => {};
  });
  const view = mount(<OrderFormTicket {...formTicketProps({ market: 'stock', loadBook, subscribeBook })} />);
  await act(async () => { await Promise.resolve(); });
  act(() => push!(tenLevels()));
  await act(async () => {
    resolveLoad!([]);
    await Promise.resolve();
  });
  expect(view.query('[data-ticket-book]')?.textContent).toContain('68,425.0');
  view.unmount();
});
