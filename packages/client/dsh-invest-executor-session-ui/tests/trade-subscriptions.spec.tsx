// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { TradeView } from '../src/TradeView.tsx';
import { sessionView } from './helpers.ts';
import { translatorFor } from '../src/i18n.ts';

it('shows agent subscriptions with their kind, key and last delivery', () => {
  const view = {
    ...sessionView(),
    subscriptions: [
      { subscriptionId: 'sub_1', agentSessionId: 'agent-1', kind: 'bars', key: 'BTCUSDT 1m', status: 'open' as const, requestedAt: 1, openedAt: 2 },
      { subscriptionId: 'sub_2', agentSessionId: 'agent-2', kind: 'orders', key: 'a1', status: 'closed' as const, requestedAt: 1, openedAt: 2, closedAt: 3 },
    ],
    injects: [
      { injectionId: 'inj_1', subscriptionId: 'sub_1', agentSessionId: 'agent-1', source: { kind: 'bars', key: 'BTCUSDT' }, messageId: 'msg_inj_1', status: 'delivered' as const, agentSeq: 1, preparedAt: 3 },
    ],
  };
  const html = renderToStaticMarkup(<TradeView view={view} t={translatorFor('zh')} />);
  expect(html).toContain('订阅');
  expect(html).toContain('bars');
  expect(html).toContain('BTCUSDT 1m');
  expect(html).toContain('agent-1');
  expect(html).toContain('delivered');
  expect(html).toContain('data-status="closed"');
});

it('hides the subscriptions block when there is nothing subscribed', () => {
  const html = renderToStaticMarkup(<TradeView view={sessionView()} t={translatorFor('zh')} />);
  expect(html).not.toContain('data-subscriptions');
});
