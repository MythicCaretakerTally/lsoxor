/**
 * 顶栏/状态栏显示名：Vela 只会写 ticker，宿主补的名字必须能贴上、并且在 Vela
 * 自己重置回 ticker 之后再补一次。
 */

import { describe, expect, it } from 'vitest';
import { createSymbolLabels } from '../../../src/client/chart/symbol-labels.ts';

const flush = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });

function mountNodes(ticker: string): HTMLElement {
  document.body.innerHTML = `<div id="root"><button class="vela-widget-symbol">${ticker}</button><span class="vela-sl-symbol">${ticker}</span><button class="vela-mb-symbol">${ticker}</button></div>`;
  return document.getElementById('root')!;
}

describe('symbol labels', () => {
  it('解析到名字后写进顶栏与状态栏，title 带完整身份', async () => {
    const root = mountNodes('603986');
    const labels = createSymbolLabels({
      root: () => root,
      symbol: () => 'tencent:603986',
      ticker: () => '603986',
      resolve: async () => '兆易创新',
    });
    labels.refresh();
    await flush();
    const top = root.querySelector('.vela-widget-symbol')!;
    const status = root.querySelector('.vela-sl-symbol')!;
    expect(top.textContent).toBe('兆易创新');
    expect(status.textContent).toBe('兆易创新');
    expect(top.getAttribute('title')).toBe('兆易创新 (603986)');
    labels.dispose();
  });

  it('窄屏底栏的 symbol 也改名，且三段式 ticker 剥掉市场段', async () => {
    const root = mountNodes('stock:000001');
    const labels = createSymbolLabels({
      root: () => root,
      symbol: () => 'tencent:stock:000001',
      ticker: () => '000001',
      resolve: async () => '平安银行',
    });
    labels.refresh();
    await flush();
    const bar = root.querySelector('.vela-mb-symbol')!;
    expect(bar.textContent).toBe('平安银行');
    expect(bar.getAttribute('title')).toBe('平安银行 (000001)');
    labels.dispose();
  });

  it('Vela 把文字重置回 ticker 后补回去', async () => {
    const root = mountNodes('603986');
    const labels = createSymbolLabels({
      root: () => root,
      symbol: () => 'tencent:603986',
      ticker: () => '603986',
      resolve: async () => '兆易创新',
    });
    labels.refresh();
    await flush();
    const top = root.querySelector('.vela-widget-symbol')!;
    top.textContent = '603986';
    await flush();
    expect(top.textContent).toBe('兆易创新');
    labels.dispose();
  });

  it('解析不到名字时保留 ticker（加密标的本来就没有别名）', async () => {
    const root = mountNodes('BTCUSDT');
    const labels = createSymbolLabels({
      root: () => root,
      symbol: () => 'binance:BTCUSDT',
      ticker: () => 'BTCUSDT',
      resolve: async () => undefined,
    });
    labels.refresh();
    await flush();
    const top = root.querySelector('.vela-widget-symbol')!;
    expect(top.textContent).toBe('BTCUSDT');
    expect(top.hasAttribute('title')).toBe(false);
    labels.dispose();
  });

  it('dispose 之后不再改节点', async () => {
    const root = mountNodes('603986');
    const labels = createSymbolLabels({
      root: () => root,
      symbol: () => 'tencent:603986',
      ticker: () => '603986',
      resolve: async () => '兆易创新',
    });
    labels.refresh();
    await flush();
    labels.dispose();
    const top = root.querySelector('.vela-widget-symbol')!;
    top.textContent = '603986';
    await flush();
    expect(top.textContent).toBe('603986');
  });
});
