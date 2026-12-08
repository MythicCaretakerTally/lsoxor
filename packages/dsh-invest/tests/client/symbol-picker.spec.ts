// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { openSymbolPicker } from '../../src/client/symbol-picker.ts';

function response(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

const ROWS = [
  { venue: 'binance', ticker: 'BTC/USDT', market: 'spot', assetClass: 'crypto', name: 'BTC / USDT' },
];

async function settle(ms: number): Promise<void> {
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, ms); }); });
}

function setInput(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

afterEach(() => { document.body.innerHTML = ''; });

describe('openSymbolPicker', () => {
  it('查询走 /catalog/search，选中后交回结构化标的', async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      const q = new URL(url, 'http://x').searchParams.get('q') ?? '';
      const rows = q === '' || q.toUpperCase().includes('BTC') ? ROWS : [];
      return response({ q, rows, total: rows.length });
    });
    let pending!: Promise<Awaited<ReturnType<typeof openSymbolPicker>>>;
    await act(async () => {
      pending = openSymbolPicker({
        venue: 'binance',
        t: (key) => key,
        fetch: fetchImpl as unknown as typeof fetch,
      });
    });
    await settle(1_200);
    expect(urls.find((url) => url.includes('/dsh-invest/catalog/search'))).toContain('venues=binance');

    const input = document.querySelector('[data-testid="batch-input"]') as HTMLInputElement | null;
    expect(input).not.toBeNull();
    await act(async () => { if (input !== null) setInput(input, 'BTC'); });
    await settle(800);
    expect(urls.some((url) => url.includes('q=BTC') && url.includes('venues=binance'))).toBe(true);

    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); });
    await expect(pending).resolves.toEqual({
      venue: 'binance',
      ticker: 'BTC/USDT',
      market: 'spot',
      assetClass: 'crypto',
    });
  });
});
