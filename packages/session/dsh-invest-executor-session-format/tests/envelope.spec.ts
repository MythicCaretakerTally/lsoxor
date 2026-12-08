// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { expect, test } from 'vitest';
import { parseExecutorEvent } from '../src/envelope.ts';

const envelope = (patch: Record<string, unknown> = {}): Record<string, unknown> => ({
  v: 2,
  seq: 1,
  at: 1,
  type: 'session/created',
  data: {},
  ...patch,
});

test('accepts a envelope and keeps refs', () => {
  const event = parseExecutorEvent(envelope({ refs: { trigger: 't', fire: 7 } }));
  expect(event.v).toBe(2);
  expect(event.refs).toEqual({ trigger: 't', fire: 7 });
  expect(event.ignorable).toBeUndefined();
});

test('rejects older envelopes and any other version', () => {
  expect(() => parseExecutorEvent({
    v: 1, seq: 1, at: 1, type: 'session/created', data: {},
  })).toThrow('invalid-envelope');
  expect(() => parseExecutorEvent(envelope({ v: '2' }))).toThrow('invalid-envelope');
  expect(() => parseExecutorEvent(envelope({ v: undefined }))).toThrow('invalid-envelope');
});

test('requires ignorable on plugin records', () => {
  expect(() => parseExecutorEvent(envelope({ type: 'plugin:x' }))).toThrow('plugin record');
  expect(() => parseExecutorEvent(envelope({ type: 'plugin:', ignorable: true }))).toThrow(
    'plugin record',
  );
  const event = parseExecutorEvent(envelope({ type: 'plugin:x', ignorable: true }));
  expect(event.type).toBe('plugin:x');
  expect(event.ignorable).toBe(true);
});

test('first-class events must not be ignorable', () => {
  expect(() => parseExecutorEvent(envelope({ ignorable: true }))).toThrow('invalid-envelope');
  expect(() => parseExecutorEvent(envelope({ ignorable: false }))).toThrow('invalid-envelope');
});

test('rejects unknown event types', () => {
  expect(() => parseExecutorEvent(envelope({ type: 'session/paused' }))).toThrow('unknown');
  expect(() => parseExecutorEvent(envelope({ type: 'order/submitted' }))).toThrow('unknown');
});

test('reports the error codes on .code', () => {
  const codeOf = (value: unknown): unknown => {
    try {
      parseExecutorEvent(value);
      return undefined;
    } catch (error) {
      return (error as { code?: unknown }).code;
    }
  };
  expect(codeOf(envelope({ v: 1 }))).toBe('invalid-envelope');
  expect(codeOf(envelope({ type: 'session/paused' }))).toBe('unknown-event');
});

test('rejects a malformed envelope', () => {
  expect(() => parseExecutorEvent(null)).toThrow('invalid-envelope');
  expect(() => parseExecutorEvent([])).toThrow('invalid-envelope');
  expect(() => parseExecutorEvent('event')).toThrow('invalid-envelope');
  expect(() => parseExecutorEvent(envelope({ seq: 0 }))).toThrow('invalid-envelope');
  expect(() => parseExecutorEvent(envelope({ seq: 1.5 }))).toThrow('invalid-envelope');
  expect(() => parseExecutorEvent(envelope({ seq: '1' }))).toThrow('invalid-envelope');
  expect(() => parseExecutorEvent(envelope({ at: -1 }))).toThrow('invalid-envelope');
  expect(() => parseExecutorEvent(envelope({ at: Number.NaN }))).toThrow('invalid-envelope');
  expect(() => parseExecutorEvent(envelope({ type: '' }))).toThrow('invalid-envelope');
  expect(() => parseExecutorEvent(envelope({ extra: 1 }))).toThrow('invalid-envelope');
  expect(() => parseExecutorEvent({
    v: 2, seq: 1, at: 1, type: 'session/created',
  })).toThrow('invalid-envelope');
});

test('refs must be a plain object of strings and numbers', () => {
  expect(() => parseExecutorEvent(envelope({ refs: [] }))).toThrow('invalid-envelope');
  expect(() => parseExecutorEvent(envelope({ refs: null }))).toThrow('invalid-envelope');
  expect(() => parseExecutorEvent(envelope({ refs: 'x' }))).toThrow('invalid-envelope');
  expect(() => parseExecutorEvent(envelope({ refs: { at: true } }))).toThrow('invalid-envelope');
  expect(() => parseExecutorEvent(envelope({ refs: { at: Number.NaN } }))).toThrow(
    'invalid-envelope',
  );
  const empty = parseExecutorEvent(envelope({ refs: Object.create(null) as Record<string, never> }));
  expect(empty.refs).toEqual({});
});

test('rejects data that cannot survive a JSON round-trip', () => {
  expect(() => parseExecutorEvent(envelope({ data: { qty: Number.NaN } }))).toThrow(
    'invalid-envelope',
  );
  expect(() => parseExecutorEvent(envelope({ data: { qty: undefined } }))).toThrow(
    'invalid-envelope',
  );
});

test('keeps a literal __proto__ ref without polluting the prototype', () => {
  const refs = JSON.parse('{"__proto__":"p","trigger":"t"}') as Record<string, unknown>;
  const event = parseExecutorEvent(envelope({ refs }));
  expect(Object.getPrototypeOf(event.refs)).toBe(Object.prototype);
  expect(Object.prototype.hasOwnProperty.call(event.refs, '__proto__')).toBe(true);
  expect(event.refs?.['__proto__']).toBe('p');
});

test('freezes the result and detaches it from the input', () => {
  const data = { qty: 1 };
  const refs = { order: 'co_1' };
  const event = parseExecutorEvent(envelope({ data, refs }));
  expect(Object.isFrozen(event)).toBe(true);
  expect(Object.isFrozen(event.data)).toBe(true);
  expect(Object.isFrozen(event.refs)).toBe(true);
  data.qty = 2;
  refs.order = 'co_2';
  expect(event.data).toEqual({ qty: 1 });
  expect(event.refs).toEqual({ order: 'co_1' });
});
