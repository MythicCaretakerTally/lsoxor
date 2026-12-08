import { act } from 'react-dom/test-utils';
import { describe, expect, it } from 'vitest';
import { createExecutorNodeStore } from '../src/conversation-core/node-store.ts';
import type { ExecutorChatNode } from '../src/conversation-core/types.ts';
import { NodeSeat } from '../src/node-seat.tsx';
import { mount } from './helpers.ts';

const node = (lastSeq: number): ExecutorChatNode => ({
  key: 'action:a1', kind: 'action', source: 'activity', anchorSeq: 1, lastSeq, time: 1, events: [],
  data: { kind: 'action' }, presentation: { at: 1 },
});

describe('NodeSeat', () => {
  it('re-renders only through the keyed source when its node changes', () => {
    const store = createExecutorNodeStore([node(1)]);
    const view = mount(<NodeSeat store={store} nodeKey="action:a1" render={(value) => <span>{String(value.lastSeq)}</span>} />);
    expect(view.text()).toBe('1');
    const before = view.query('span');
    act(() => { store.replace([node(2)]); });
    expect(view.text()).toBe('2');
    expect(view.query('span')).toBe(before);
  });

  it('does not remount a stable key when an older sibling is prepended', () => {
    const store = createExecutorNodeStore([node(1)]);
    const view = mount(<NodeSeat store={store} nodeKey="action:a1" render={(value) => <span>{String(value.lastSeq)}</span>} />);
    const before = view.query('span');
    act(() => {
      store.replace([
        { ...node(1), key: 'action:a0', anchorSeq: 0, lastSeq: 0 },
        node(2),
      ]);
    });
    expect(view.text()).toBe('2');
    expect(view.query('span')).toBe(before);
  });
});
