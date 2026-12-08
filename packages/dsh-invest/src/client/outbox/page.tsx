// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `invest:outbox` 页面：宿主页面栈里的消息中心。
 *
 * 不再用 Modal：列表是整页，返回键/滚动/Esc/浏览器后退都由页面栈负责；窄屏与
 * 宽屏同一份实现，子插件的首页与图表页只调用 `openOutbox()`。
 *
 * @module dsh-invest/client/outbox/page
 */

import { createElement, type ReactElement } from 'react';
import type { OutboxMessage } from '../../shared/invest/outbox.ts';
import { currentInvestService } from '../invest/current.ts';
import type { PageRenderProps } from '../invest/pages.ts';
import { PageHeader } from '../pages/page-header.tsx';
import { OutboxPanel } from './panel.tsx';
import { outboxStore } from './singleton.ts';
import { useOutbox } from './hooks.ts';

/** 消息页没有入口参数。 */
export type OutboxPageParams = Record<string, never>;

/** 打开消息指向的标的；返回是否真的打开了。 */
function openInstrumentOf(message: OutboxMessage): boolean {
  const refs = message.refs;
  const ticker = refs?.ticker?.trim() ?? '';
  if (ticker === '') return false;
  const service = currentInvestService();
  if (service === undefined) return false;
  try {
    return service.openInstrument({
      ticker,
      ...(refs?.venue === undefined ? {} : { venue: refs.venue }),
      ...(refs?.market === undefined ? {} : { market: refs.market }),
      ...(refs?.name === undefined ? {} : { name: refs.name }),
    });
  } catch {
    return false;
  }
}

/**
 * 标已读再跳转；标的页压在消息页之上，返回仍回到消息列表。
 * @param message - 被点的那条消息。
 */
function activateOf(message: OutboxMessage): void {
  const store = outboxStore();
  if (message.readAt === undefined) void store.markRead([message.id]);
  if (openInstrumentOf(message)) return;
  const url = message.refs?.url;
  if (url !== undefined && url !== '') window.open(url, '_blank', 'noopener,noreferrer');
}

/**
 * 消息页。
 * @param props - 页面栈给的返回、翻译与语言。
 * @returns 整页。
 */
export function OutboxPage({ back, t, locale }: PageRenderProps<OutboxPageParams>): ReactElement {
  const snapshot = useOutbox();
  const store = outboxStore();
  return createElement('div', { className: 'dsh-invest-outbox-page', 'data-testid': 'outbox-page' },
    createElement(PageHeader, { title: t('outbox.title'), back, t }),
    createElement('div', { className: 'dsh-invest-outbox-page-body' },
      createElement(OutboxPanel, {
        t,
        ...(locale === undefined ? {} : { locale }),
        snapshot,
        onSelect: activateOf,
        onMarkAllRead: () => { void store.markRead('all'); },
        onRetry: () => { void store.refresh(); },
      })));
}
