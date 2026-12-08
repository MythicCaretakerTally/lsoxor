// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ActionThread, collapseThread, ensureActionUiStyles, ACTION_UI_CSS } from '../src/index.ts';
import { approval, inbox, reconcile } from './helpers.ts';

const items = [
  { kind: 'action' as const, action: inbox() },
  { kind: 'approval' as const, approval: approval() },
  { kind: 'approval' as const, approval: approval({ outcome: 'approved' }) },
  { kind: 'reconcile' as const, reconcile: reconcile() },
];

it('keeps exactly one approval row per action and the last one wins', () => {
  const collapsed = collapseThread(items);
  expect(collapsed.filter((i) => i.kind === 'approval')).toHaveLength(1);
  expect(collapsed.find((i) => i.kind === 'approval')).toMatchObject({ approval: { outcome: 'approved' } });
  expect(collapsed.map((i) => i.kind)).toEqual(['action', 'approval', 'reconcile']);
});

it('renders each row once in input order', () => {
  const html = renderToStaticMarkup(<ActionThread items={items} />);
  expect((html.match(/data-action-card/g) ?? []).length).toBe(1);
  expect((html.match(/data-approval-thread/g) ?? []).length).toBe(1);
  expect((html.match(/data-reconcile-thread/g) ?? []).length).toBe(1);
  expect(html.indexOf('data-action-card')).toBeLessThan(html.indexOf('data-approval-thread'));
  expect(html.indexOf('data-approval-thread')).toBeLessThan(html.indexOf('data-reconcile-thread'));
});

it('scopes every selector and injects the stylesheet once', () => {
  for (const selector of ACTION_UI_CSS.matchAll(/(^|\})\s*([^@{}][^{}]*)\{/g)) {
    for (const part of (selector[2] ?? '').split(',')) {
      const trimmed = part.trim();
      if (trimmed === '' || trimmed.startsWith('@')) continue;
      expect(trimmed.startsWith('.dsh-invest-executor-action')).toBe(true);
    }
  }
  ensureActionUiStyles(document);
  ensureActionUiStyles(document);
  expect(document.querySelectorAll('style[data-dsh-invest-executor="action-ui"]')).toHaveLength(1);
});
