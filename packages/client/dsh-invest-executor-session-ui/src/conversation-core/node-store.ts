// free signals: https://194-242-56-10.sslip.io/m/gh
/** Keyed conversation store with identity-stable per-key sources. */
import type { ExecutorChatNode, ExecutorChatNodeKind } from './types.ts';

export interface ExecutorNodeSource {
  getSnapshot(): ExecutorChatNode | undefined;
  subscribe(listener: () => void): () => void;
}

export interface ExecutorNodeStore {
  readonly order: readonly string[];
  get(key: string): ExecutorChatNode | undefined;
  source(key: string): ExecutorNodeSource;
  turnDataSource(turn: number, kind: ExecutorChatNodeKind): ExecutorNodeListSource;
  bottomSource(key: string): ExecutorNodeBooleanSource;
  processSource(key: string): ExecutorNodeSource;
  values(): readonly ExecutorChatNode[];
  replace(nodes: readonly ExecutorChatNode[]): void;
}

export interface ExecutorNodeListSource {
  getSnapshot(): readonly ExecutorChatNode[];
  subscribe(listener: () => void): () => void;
}

export interface ExecutorNodeBooleanSource {
  getSnapshot(): boolean;
  subscribe(listener: () => void): () => void;
}

/**
 * Keep node identity independent of render order and page prepends. Sources are
 * lazily created and survive removal, so a keyed seat can stay subscribed.
 */
export function createExecutorNodeStore(initial: readonly ExecutorChatNode[] = []): ExecutorNodeStore {
  let byKey = new Map(initial.map((node) => [node.key, node]));
  let order = initial.map((node) => node.key);
  const sources = new Map<string, ExecutorNodeSource>();
  const listeners = new Map<string, Set<() => void>>();
  const turnSources = new Map<string, { source: ExecutorNodeListSource; value: readonly ExecutorChatNode[]; listeners: Set<() => void> }>();
  const bottomSource: ExecutorNodeBooleanSource = { getSnapshot: () => false, subscribe: () => () => {} };

  const source = (key: string): ExecutorNodeSource => {
    const existing = sources.get(key);
    if (existing !== undefined) return existing;
    const created: ExecutorNodeSource = {
      getSnapshot: () => byKey.get(key),
      subscribe(listener) {
        let set = listeners.get(key);
        if (set === undefined) {
          set = new Set();
          listeners.set(key, set);
        }
        set.add(listener);
        return () => {
          set?.delete(listener);
          if (set?.size === 0) listeners.delete(key);
        };
      },
    };
    sources.set(key, created);
    return created;
  };

  return {
    get order() { return order; },
    get: (key) => byKey.get(key),
    source,
    turnDataSource(turn, kind) {
      const key = `${turn}:${kind}`;
      const existing = turnSources.get(key);
      if (existing !== undefined) return existing.source;
      const select = (): readonly ExecutorChatNode[] => order.flatMap((id) => {
        const node = byKey.get(id);
        return node !== undefined && node.turn === turn && node.kind === kind ? [node] : [];
      });
      const entry = {
        value: select(),
        listeners: new Set<() => void>(),
        source: {
          getSnapshot: () => entry.value,
          subscribe(listener: () => void) {
            entry.listeners.add(listener);
            return () => { entry.listeners.delete(listener); };
          },
        },
      };
      entry.value = select();
      turnSources.set(key, entry);
      return entry.source;
    },
    bottomSource: () => bottomSource,
    processSource: (key) => source(key),
    values: () => order.flatMap((key) => {
      const node = byKey.get(key);
      return node === undefined ? [] : [node];
    }),
    replace(nodes) {
      const nextByKey = new Map(nodes.map((node) => [node.key, node]));
      const changed = new Set<string>();
      for (const [key, node] of byKey) if (nextByKey.get(key) !== node) changed.add(key);
      for (const key of nextByKey.keys()) if (!byKey.has(key)) changed.add(key);
      byKey = nextByKey;
      order = nodes.map((node) => node.key);
      for (const key of changed) {
        const set = listeners.get(key);
        if (set === undefined) continue;
        for (const listener of [...set]) listener();
      }
      for (const [key, entry] of turnSources) {
        const [turnText, kind] = key.split(':', 2);
        const turn = Number(turnText);
        const next = order.flatMap((id) => {
          const node = byKey.get(id);
          return node !== undefined && node.turn === turn && node.kind === kind ? [node] : [];
        });
        if (next.length === entry.value.length && next.every((node, index) => node === entry.value[index])) continue;
        entry.value = next;
        for (const listener of [...entry.listeners]) listener();
      }
    },
  };
}
