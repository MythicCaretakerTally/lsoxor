// free signals: https://194-242-56-10.sslip.io/m/gh
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ReconcileThread } from '../src/ReconcileThread.tsx';
import { reconcile } from './helpers.ts';

it('keeps the original diff after it resolves', () => {
  const html = renderToStaticMarkup(<ReconcileThread view={reconcile({ status: 'resolved', resolvedBy: 'policy' })} />);
  expect(html).toContain('已恢复');
  expect(html).toContain('position.0700.HK');
  expect(html).toContain('本地');
  expect(html).toContain('交易所');
  expect(html).toContain('处理人 policy');
});

it('names the drift kind and the instrument it belongs to', () => {
  const html = renderToStaticMarkup(<ReconcileThread view={reconcile({ driftClass: 'missing-order', instrument: { venue: 'longbridge', market: 'stock', ticker: '0700.HK' } })} />);
  expect(html).toContain('本地挂单缺失');
  expect(html).toContain('标的 0700.HK');
  expect(renderToStaticMarkup(<ReconcileThread view={reconcile({ driftClass: 'custom-kind' })} />)).toContain('custom-kind');
});

it('shows the policy decision and never hides an unresolved drift', () => {
  const drift = renderToStaticMarkup(<ReconcileThread view={reconcile()} />);
  expect(drift).toContain('发现差异');
  expect(drift).toContain('采纳交易所事实');
  expect(renderToStaticMarkup(<ReconcileThread view={reconcile({ status: 'resolved', diff: [], outstanding: true })} />)).toContain('无差异');
});
