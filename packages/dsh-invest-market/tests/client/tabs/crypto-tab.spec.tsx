/**
 * 加密货币分类页：市值榜、名次来源与打开动作。
 *
 * @module dsh-invest-market/tests/client/tabs/crypto-tab
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { CryptoTab } from '../../../src/client/tabs/crypto-tab.tsx';
import { createLocaleSource } from '../../../src/client/i18n.ts';
import { CATEGORY_META } from '../../../src/client/category-meta.ts';
import type { MarketCategory, MarketTabProps, OpenInstrumentTarget } from '../../../src/client/types.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';
import { framesData } from '../helpers/data.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const CATEGORIES: readonly MarketCategory[] = CATEGORY_META.map((meta) => ({
  ...meta,
  icon: () => null,
  component: () => null,
}) as unknown as MarketCategory);

const FRAME = {
  rows: [
    { id: 'bitcoin', symbol: 'btc', name: 'Bitcoin', rank: 1, price: 59404, changePct24h: -5.99, marketCap: 1_194_591_992_295 },
    { id: 'ethereum', symbol: 'eth', name: 'Ethereum', rank: 2, price: 3412.5, changePct24h: 1.2, marketCap: 410_000_000_000 },
    // 上游漏了 rank：用本次序号，而不是画 0。
    { id: 'tether', symbol: 'usdt', name: 'Tether', rank: 0, price: 1, changePct24h: 0.01, marketCap: 120_000_000_000 },
  ],
};

const STATS = {
  totalMarketCapUsd: 3_000_000_000_000,
  totalVolumeUsd: 120_000_000_000,
  btcDominancePct: 56.2,
  marketCapChangePct24h: -3.5,
  activeCoins: 21368,
};

/** 挂加密货币页。 */
function mountCrypto(options: {
  readonly onOpenInstrument?: (target: OpenInstrumentTarget) => void;
} = {}): { view: Mounted; calls: ReturnType<typeof framesData>['calls'] } {
  const fake = framesData({ 'market:crypto-top': FRAME, 'market:crypto-global': STATS });
  const props: MarketTabProps = {
    data: fake.api,
    localeSource: createLocaleSource(),
    nonce: 0,
    active: true,
    activeId: 'crypto',
    categories: CATEGORIES,
    selectTab: () => undefined,
    ...(options.onOpenInstrument === undefined ? {} : { onOpenInstrument: options.onOpenInstrument }),
  };
  return { view: mount(createElement(CryptoTab, props)), calls: fake.calls };
}

describe('CryptoTab', () => {
  it('名次取上游 rank；缺 rank 时退到本次序号', async () => {
    const { view } = mountCrypto();
    mounted = view;
    await flush();
    const card = view.query('[data-module="coin-cap"]');
    const rows = card?.querySelectorAll('.dsh-invest-market-row') ?? [];
    expect(rows).toHaveLength(3);
    expect(rows[0]?.querySelector('.dsh-invest-market-rank')?.textContent).toBe('1');
    expect(rows[1]?.querySelector('.dsh-invest-market-rank')?.textContent).toBe('2');
    expect(rows[2]?.querySelector('.dsh-invest-market-rank')?.textContent).toBe('3');
  });

  it('代码行是「符号 · 市值」，价格与 24h 涨跌分列', async () => {
    const { view } = mountCrypto();
    mounted = view;
    await flush();
    const first = view.query('[data-module="coin-cap"] .dsh-invest-market-row')!;
    expect(first.querySelector('.dsh-invest-market-code')?.textContent).toBe('BTC · 1.19T');
    expect(first.querySelector('.dsh-invest-market-primary')?.textContent).toBe('59,404.00');
    expect(first.querySelector('.dsh-invest-market-secondary')?.textContent).toBe('-5.99%');
    expect(first.querySelector('.dsh-invest-market-secondary')?.classList.contains('is-down')).toBe(true);
  });

  it('点一行打开 quote-only 详情（裸符号，由核心按目录解析）', async () => {
    const open = vi.fn();
    const { view } = mountCrypto({ onOpenInstrument: open });
    mounted = view;
    await flush();
    const row = view.query('[data-module="coin-cap"] .dsh-invest-market-row.is-clickable') as HTMLElement | null;
    await flush(() => { row?.click(); });
    expect(open).toHaveBeenCalledWith(expect.objectContaining({
      template: 'stock',
      name: 'Bitcoin',
      price: 59404,
      changePct: -5.99,
    }));
  });

  it('四张榜：市值 / 成交额 / 24h 涨幅 / 24h 跌幅', async () => {
    const { view } = mountCrypto();
    mounted = view;
    await flush();
    const cards = view.queryAll('.dsh-invest-market-card');
    expect(cards.map((one) => one.getAttribute('data-module'))).toEqual(['coin-cap', 'coin-volume', 'coin-gainers', 'coin-losers']);
  });

  it('总览条画总市值 / 24h 成交额 / BTC 占比 / 24h 变动', async () => {
    const { view } = mountCrypto();
    mounted = view;
    await flush();
    const stats = view.query('.dsh-invest-market-stats');
    expect(stats).not.toBeNull();
    expect(stats?.textContent).toContain('3.00T');
    expect(stats?.textContent).toContain('120.00B');
    expect(stats?.textContent).toContain('56.2%');
    expect(stats?.textContent).toContain('-3.50%');
    expect(stats?.querySelector('.dsh-invest-market-stat-value.is-down')).not.toBeNull();
  });

  it('不显示数据源脚注', async () => {
    const { view } = mountCrypto();
    mounted = view;
    await flush();
    expect(view.text()).not.toContain('CoinGecko');
  });
});
