// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/** Keyed NodeKind renderer registry, the executor counterpart of ui-chat node seats. */
import type { ReactElement } from 'react';
import type { ExecutorSessionView } from 'dsh-invest-executor-api';
import type { ChatRow } from '../chat-row-model.ts';
import type { Translate } from '../i18n.ts';
import type { ChatMode } from '../state.ts';
import type { ExecutorChatNode, ExecutorChatNodeKind } from './types.ts';

export interface ExecutorNodeRendererProps {
  readonly node: ExecutorChatNode;
  /** The row this Node materialized into; kinds own layout, not data extraction. */
  readonly row: ChatRow;
  readonly view: ExecutorSessionView;
  readonly t: Translate;
  readonly mode: ChatMode;
  /** Present only for the turn-process control seat. */
  readonly open?: boolean;
  readonly onToggle?: () => void;
  /** A Turn with no process members has nothing to fold: render a label, not a control. */
  readonly empty?: boolean;
  /** False for failed/interrupted/running Turns: the label stays, the control disappears. */
  readonly canCollapse?: boolean;
}

export type ExecutorNodeRenderer = (props: ExecutorNodeRendererProps) => ReactElement | null;

const renderers = new Map<ExecutorChatNodeKind, ExecutorNodeRenderer>();

/** Register one renderer; replacing the same kind is intentional for plugins/tests. */
export function registerExecutorNodeRenderer(kind: ExecutorChatNodeKind, renderer: ExecutorNodeRenderer): () => void {
  const previous = renderers.get(kind);
  renderers.set(kind, renderer);
  return () => {
    if (renderers.get(kind) !== renderer) return;
    if (previous === undefined) renderers.delete(kind);
    else renderers.set(kind, previous);
  };
}

/** @returns the renderer for a Node kind, or undefined for an unknown surface. */
export function resolveExecutorNodeRenderer(kind: ExecutorChatNodeKind): ExecutorNodeRenderer | undefined {
  return renderers.get(kind);
}

/** Test/plugin isolation hook. */
export function clearExecutorNodeRenderers(): void {
  renderers.clear();
}
