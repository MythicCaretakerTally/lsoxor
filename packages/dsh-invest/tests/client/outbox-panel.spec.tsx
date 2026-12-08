// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * outbox 列表：分组、筛选、未读、空态与失败态。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ComponentProps } from 'react';
import { OutboxPanel } from '../../src/client/outbox/panel.tsx';
import { fallbackTranslate } from '../../src/client/i18n.ts';
import type { OutboxSnapshot } from '../../src/client/outbox/store.ts';
import type { OutboxMessage } from '../../src/shared/invest/outbox.ts';
import { flush, mount, type Mounted } from './helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const NOW = new Date(2026, 11, 9, 3, 0, 0).getTime();

function messageOf(overrides: Partial<OutboxMessage> & Pick<OutboxMessage, 'id' | 'title' | 'at'>): OutboxMessage {
  return {
    kind: 'price-alert',
    severity: 'warning',
    ...overrides,
  };
}

const TODAY = new Date(2026, 11, 9, 2, 0, 0).toISOString();
const YESTERDAY = new Date(2026, 11, 8, 20, 0, 0).toISOString();

function snapshotOf(items: readonly OutboxMessage[], overrides: Partial<OutboxSnapshot> = {}): OutboxSnapshot {
  return {
    status: 'ready',
    syncing: false,
    items,
    unread: items.filter((one) => one.readAt === undefined).length,
    cached: false,
    ...overrides,
  };
}

function render(props: Partial<ComponentProps<typeof OutboxPanel>> = {}): Mounted {
  mounted = mount(createElement(OutboxPanel, {
    t: fallbackTranslate,
    locale: 'en',
    snapshot: snapshotOf([
      messageOf({ id: 'm1', title: 'BTC 上穿 100', body: 'BTCUSDT 上穿 100 · 1m close 101', at: TODAY }),
      messageOf({ id: 'm2', title: 'TSLA 跌破 200', at: TODAY, readAt: new Date(2026, 11, 9, 2, 30, 0).toISOString() }),
      messageOf({ id: 'm3', title: '脚本提醒', at: YESTERDAY, kind: 'chart-alert', severity: 'info' }),
    ]),
    now: NOW,
    onSelect: vi.fn(),
    onMarkAllRead: vi.fn(),
    onRetry: vi.fn(),
    ...props,
  }));
  return mounted;
}

async function clickText(view: Mounted, selector: string, text: string): Promise<void> {
  const target = [...view.queryAll(selector)].find((node) => node.textContent?.includes(text));
  expect(target).toBeDefined();
  await flush(() => { (target as HTMLElement).click(); });
}

describe('outbox 列表', () => {
  it('按自然日分组,未读行带状态', async () => {
    const view = render();
    await flush(() => {});
    expect(view.text()).toContain('Today');
    expect(view.text()).toContain('Yesterday');
    expect(view.text()).toContain('BTC 上穿 100');
    const rows = view.queryAll('.dsh-invest-outbox-row');
    expect(rows).toHaveLength(3);
    expect(rows[0]?.getAttribute('aria-label')).toContain('Price alert');
    expect(rows[2]?.getAttribute('aria-label')).toContain('Chart alert');
    expect(view.text()).toContain('1h ago');
    expect(rows.filter((row) => row.getAttribute('data-unread') === '1')).toHaveLength(2);
    expect(view.queryAll('.dsh-invest-outbox-group')).toHaveLength(2);
  });

  it('筛选未读与图表', async () => {
    const view = render();
    await flush(() => {});
    await clickText(view, '.dsh-invest-outbox-filter', 'Unread');
    expect(view.text()).not.toContain('TSLA 跌破 200');
    expect(view.text()).toContain('BTC 上穿 100');

    await clickText(view, '.dsh-invest-outbox-filter', 'Charts');
    expect(view.text()).toContain('脚本提醒');
    expect(view.text()).not.toContain('BTC 上穿 100');
  });

  it('全部已读只有存在未读时可点', async () => {
    const onMarkAllRead = vi.fn();
    const view = render({ onMarkAllRead });
    await flush(() => {});
    await clickText(view, '.dsh-invest-outbox-readall', 'Mark all read');
    expect(onMarkAllRead).toHaveBeenCalledTimes(1);

    view.rerender(createElement(OutboxPanel, {
      t: fallbackTranslate,
      snapshot: snapshotOf([messageOf({ id: 'm1', title: 'read', at: TODAY, readAt: TODAY })]),
      now: NOW,
      onSelect: vi.fn(),
      onMarkAllRead,
      onRetry: vi.fn(),
    }));
    const button = view.query('.dsh-invest-outbox-readall') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it('空态与首次同步骨架', async () => {
    const empty = render({ snapshot: snapshotOf([]) });
    await flush(() => {});
    expect(empty.text()).toContain('No new messages');
    expect(empty.text()).toContain('Price alerts, event reminders, and chart script alerts appear here.');

    empty.rerender(createElement(OutboxPanel, {
      t: fallbackTranslate,
      snapshot: snapshotOf([], { syncing: true }),
      now: NOW,
      onSelect: vi.fn(),
      onMarkAllRead: vi.fn(),
      onRetry: vi.fn(),
    }));
    expect(empty.queryAll('.dsh-invest-outbox-skeleton-row')).toHaveLength(3);
  });

  it('读失败时保留列表并给出重试', async () => {
    const onRetry = vi.fn();
    const view = render({
      snapshot: snapshotOf([
        messageOf({ id: 'm1', title: 'cached', at: TODAY }),
      ], { status: 'error', cached: true, error: 'offline' }),
      onRetry,
    });
    await flush(() => {});
    expect(view.text()).toContain('cached');
    expect(view.text()).toContain("Messages didn't load");
    await clickText(view, '.dsh-invest-outbox-retry', 'Retry');
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('点一行交给调用方,不在列表里做跳转', async () => {
    const onSelect = vi.fn();
    const view = render({ onSelect });
    await flush(() => {});
    const row = view.queryAll('.dsh-invest-outbox-row')[0] as HTMLElement;
    await flush(() => { row.click(); });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0]?.[0]).toMatchObject({ id: 'm1' });
  });
});
