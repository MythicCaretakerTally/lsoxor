// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { useSyncExternalStore, type ReactElement } from 'react';
import type { ExecutorChatNode, ExecutorNodeStore } from './conversation-core/index.ts';

/**
 * One UI seat per Node key. The cell subscribes to the key's NodeSource, so a
 * live patch only re-renders the seats whose Node value actually changed.
 */
export function NodeSeat({ store, nodeKey, render }: {
  readonly store: ExecutorNodeStore;
  readonly nodeKey: string;
  readonly render: (node: ExecutorChatNode) => ReactElement | null;
}): ReactElement | null {
  const source = store.source(nodeKey);
  const node = useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot);
  return node === undefined ? null : render(node);
}
