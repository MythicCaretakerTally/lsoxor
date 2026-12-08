// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { pruneDeadLinks } from '../../../src/host/trading/executor-link-view.ts';

const linked = (sessionIds: readonly string[]) => ({
  status: 'linked' as const,
  sessionIds,
});

it('keeps the link untouched while every session is alive', () => {
  expect(pruneDeadLinks(linked(['agent-1', 'agent-2']), () => true)).toBeUndefined();
});

it('drops only the dead sessions', () => {
  expect(pruneDeadLinks(linked(['agent-1', 'agent-2']), (id) => id === 'agent-2')).toEqual({
    status: 'linked', sessionIds: ['agent-2'],
  });
});

it('says broken when none of the linked sessions is alive', () => {
  expect(pruneDeadLinks(linked(['agent-1', 'agent-2']), () => false)).toEqual({ status: 'broken' });
});

it('leaves none and broken alone', () => {
  expect(pruneDeadLinks({ status: 'none' }, () => false)).toBeUndefined();
  expect(pruneDeadLinks({ status: 'broken' }, () => true)).toBeUndefined();
});
