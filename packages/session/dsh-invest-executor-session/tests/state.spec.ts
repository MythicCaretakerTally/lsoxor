// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { expect, test } from 'vitest';
import type { ExecutorEvent } from 'dsh-invest-executor-session-format';
import {
  EXECUTOR_SESSION_TRANSITIONS_,
  isSessionStateEvent,
  reduceExecutorSessionState,
  stateAfter,
} from '../src/state.ts';

const ev = (type: string, seq = 1): ExecutorEvent => ({
  v: 2,
  seq,
  at: 1762596180000 + seq,
  type: type as ExecutorEvent['type'],
  data: {},
});

test('created->running->stopped and recovered ignored', () => {
  expect(reduceExecutorSessionState([
    ev('session/created', 1),
    ev('session/started', 2),
    ev('session/recovered', 3),
    ev('session/stopped', 4),
  ])).toBe('stopped');
});

test('rejects pause, created->stopped jumps and post-stopped start', () => {
  expect(() => reduceExecutorSessionState([ev('session/paused')])).toThrow('invalid-transition');
  expect(() => reduceExecutorSessionState([ev('session/created'), ev('session/stopped', 2)])).toThrow(
    'invalid-transition',
  );
  expect(() => reduceExecutorSessionState([
    ev('session/created', 1),
    ev('session/started', 2),
    ev('session/stopped', 3),
    ev('session/started', 4),
  ])).toThrow('invalid-transition');
});

test('maps the four state events and keeps two terminal states', () => {
  expect(stateAfter('created', 'session/created')).toBe('created');
  expect(stateAfter('created', 'session/started')).toBe('running');
  expect(stateAfter('created', 'session/stopped')).toBeUndefined();
  expect(stateAfter('created', 'session/failed')).toBeUndefined();
  expect(stateAfter('running', 'session/stopped')).toBe('stopped');
  expect(stateAfter('running', 'session/failed')).toBe('failed');
  expect(stateAfter('running', 'session/started')).toBeUndefined();
  expect(stateAfter('running', 'session/created')).toBeUndefined();
  expect(stateAfter('stopped', 'session/stopped')).toBeUndefined();
  expect(stateAfter('stopped', 'session/started')).toBeUndefined();
  expect(stateAfter('failed', 'session/stopped')).toBeUndefined();
  expect(stateAfter('created', 'session/recovered')).toBeUndefined();
  expect(EXECUTOR_SESSION_TRANSITIONS_.stopped).toEqual([]);
  expect(EXECUTOR_SESSION_TRANSITIONS_.failed).toEqual([]);
});

test('recovered is a session event but not a state event', () => {
  expect(isSessionStateEvent('session/created')).toBe(true);
  expect(isSessionStateEvent('session/started')).toBe(true);
  expect(isSessionStateEvent('session/stopped')).toBe(true);
  expect(isSessionStateEvent('session/failed')).toBe(true);
  expect(isSessionStateEvent('session/recovered')).toBe(false);
  expect(isSessionStateEvent('policy/set')).toBe(false);
});

test('other groups do not move state but unknown session events are corruption', () => {
  expect(reduceExecutorSessionState([
    ev('session/created'),
    ev('policy/set', 2),
    ev('cycle/start', 3),
  ])).toBe('created');
  expect(() => reduceExecutorSessionState([ev('session/resumed')])).toThrow('invalid-transition');
  expect(() => reduceExecutorSessionState([ev('session/created'), ev('session/paused', 2)])).toThrow(
    'invalid-transition',
  );
});

const startedThenStopped = (): ExecutorEvent[] => [
  ev('session/created', 1),
  ev('session/started', 2),
  ev('session/stopped', 3),
];

test('terminal states only accept title', () => {
  expect(reduceExecutorSessionState([...startedThenStopped(), ev('title/title', 4)])).toBe('stopped');
  expect(reduceExecutorSessionState([
    ev('session/created', 1),
    ev('session/started', 2),
    ev('session/failed', 3),
    ev('title/title', 4),
  ])).toBe('failed');
  expect(() => reduceExecutorSessionState([...startedThenStopped(), ev('log/repaired', 4)])).toThrow(
    'invalid-transition',
  );
  expect(() => reduceExecutorSessionState([
    ev('session/created', 1),
    ev('session/started', 2),
    ev('session/failed', 3),
    ev('cycle/start', 4),
  ])).toThrow('invalid-transition');
});

test('session/recovered only appends while running', () => {
  expect(reduceExecutorSessionState([
    ev('session/created', 1),
    ev('session/started', 2),
    ev('session/recovered', 3),
  ])).toBe('running');
  expect(() => reduceExecutorSessionState([
    ev('session/created', 1),
    ev('session/recovered', 2),
  ])).toThrow('invalid-transition');
  expect(() => reduceExecutorSessionState([...startedThenStopped(), ev('session/recovered', 4)])).toThrow(
    'invalid-transition',
  );
  expect(() => reduceExecutorSessionState([
    ev('session/created', 1),
    ev('session/started', 2),
    ev('session/failed', 3),
    ev('session/recovered', 4),
  ])).toThrow('invalid-transition');
});
