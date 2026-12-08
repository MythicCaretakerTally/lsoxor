// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ActivityEventView, ExecutorTurnView } from 'dsh-invest-executor-api';
import { buildExecutorNodes } from '../src/conversation-core/build-nodes.ts';
import {
  allExecutorNodeKindsRendered,
  registerDefaultExecutorNodeRenderers,
} from '../src/executor-node-renderers.tsx';
import { chatRowOfNode } from '../src/conversation-rows.ts';
import {
  clearExecutorNodeRenderers,
  resolveExecutorNodeRenderer,
  type ExecutorChatNodeKind,
} from '../src/conversation-core/index.ts';
import { translatorFor } from '../src/i18n.ts';
import { sessionView } from './helpers.ts';

const ALL_KINDS: readonly ExecutorChatNodeKind[] = [
  'clock-tick', 'turn-process', 'action', 'order', 'fill', 'approval', 'account', 'reconcile', 'system', 'error',
];

const event = (seq: number, type: string, data: Record<string, unknown> = {}): ActivityEventView => ({ seq, time: seq, type, data });
const TURN: ExecutorTurnView = { turn: 1, anchorSeq: 1, turnSeq: 2, tickSeq: 1, time: 1, status: 'closed', endSeq: 9 };

describe('executor node renderers', () => {
  it('registers a renderer for every Node kind', () => {
    registerDefaultExecutorNodeRenderers();
    expect(ALL_KINDS.filter((kind) => resolveExecutorNodeRenderer(kind) === undefined)).toEqual([]);
    expect(allExecutorNodeKindsRendered(ALL_KINDS)).toBe(true);
  });

  it('reports a missing renderer instead of claiming coverage', () => {
    registerDefaultExecutorNodeRenderers();
    clearExecutorNodeRenderers();
    expect(allExecutorNodeKindsRendered(ALL_KINDS)).toBe(false);
    registerDefaultExecutorNodeRenderers();
  });

  it('renders the terminal reconcile phase through the registry', () => {
    registerDefaultExecutorNodeRenderers();
    const activity = [
      event(1, 'scheduler/tick'), event(2, 'cycle/start', { turn: 1 }),
      event(3, 'reconcile/started', { turn: 1, executorId: 'e1', accountId: 'a1' }),
      event(4, 'reconcile/failed', { turn: 1, executorId: 'e1', accountId: 'a1' }),
      event(5, 'cycle/end', { turn: 1, reason: 'error' }),
    ];
    const view = sessionView();
    const t = translatorFor('zh');
    const node = buildExecutorNodes({ activity, turns: [TURN] }).find((entry) => entry.key === 'reconcile:e1:a1')!;
    const row = chatRowOfNode({ node, view, t, selectedAccountIds: [], turns: [TURN] })!;
    const renderer = resolveExecutorNodeRenderer('reconcile')!;
    expect(renderToStaticMarkup(renderer({ node, row, view, t, mode: 'detailed' }))).toContain('对账失败');
  });
});
