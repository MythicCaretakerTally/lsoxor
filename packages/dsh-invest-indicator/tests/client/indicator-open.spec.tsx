// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flush } from './helpers/kit.ts';
import type { ChartApi } from 'dsh-invest/client/service';
import { openIndicatorPicker } from '../../src/client/picker/open.ts';

afterEach(() => { document.body.innerHTML = ''; });

function makeApi() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const api = {
    locale: 'zh',
    indicators: {
      supported: true,
      native: async () => [{ type: 'rsi', title: 'RSI', supported: true, present: false }],
      handles: () => [],
      add: async () => 'h1',
      remove: () => {},
    },
    dialog: {
      open(options: { render(host: HTMLElement, close: () => void): () => void }) {
        return options.render(host, () => {});
      },
    },
    onMarketChange: () => () => {},
    toast: vi.fn(),
  } as unknown as ChartApi;
  return { api, host };
}

describe('打开 native 指标选择器', () => {
  it('把 picker 挂到 dialog host，关闭时卸载', async () => {
    const { api, host } = makeApi();
    let close: (() => void) | undefined;
    await flush(() => { close = openIndicatorPicker(api); });
    expect(host.textContent).toContain('RSI');
    await flush(() => { close?.(); });
    expect(host.textContent).toBe('');
  });
});
