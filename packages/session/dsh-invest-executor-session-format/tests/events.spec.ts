import { expect, test } from 'vitest';
import {
  EXECUTOR_EVENT_GROUPS,
  EXECUTOR_EVENT_TYPES,
  groupOf,
  isEventType,
} from '../src/events.ts';

test('has 24 groups and 73 exact types', () => {
  expect(EXECUTOR_EVENT_GROUPS).toHaveLength(24);
  expect(EXECUTOR_EVENT_TYPES).toHaveLength(73);
  expect(EXECUTOR_EVENT_TYPES).toContain('session/started');
  expect(EXECUTOR_EVENT_TYPES).not.toContain('session/paused');
  expect(EXECUTOR_EVENT_TYPES).not.toContain('reconcile/assigned');
  expect(EXECUTOR_EVENT_TYPES).toContain('risk/liquidation');
});

test('type prefixes cover exactly the declared groups', () => {
  expect(new Set(EXECUTOR_EVENT_TYPES.map(groupOf))).toEqual(new Set(EXECUTOR_EVENT_GROUPS));
  expect(new Set(EXECUTOR_EVENT_TYPES).size).toBe(73);
});

test('guards only accept types', () => {
  expect(isEventType('order/intent')).toBe(true);
  expect(isEventType('session/paused')).toBe(false);
  expect(isEventType('plugin:x')).toBe(false);
  expect(groupOf('market/watch-truncated')).toBe('market');
});
