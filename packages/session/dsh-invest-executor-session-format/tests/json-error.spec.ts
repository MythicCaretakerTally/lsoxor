// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { expect, test } from 'vitest';
import { SessionFormatError } from '../src/errors.ts';
import { assertLosslessJson, cloneLosslessJson } from '../src/json.ts';

test('clones lossless JSON without sharing references', () => {
  const input = { a: [1, 'x', null, true], b: { c: 2 } };
  const copy = cloneLosslessJson(input);
  expect(copy).toEqual(input);
  expect(copy).not.toBe(input);
  copy.b.c = 3;
  expect(input.b.c).toBe(2);
});

test('rejects values JSON cannot round-trip', () => {
  expect(() => assertLosslessJson({ a: undefined })).toThrow('invalid-event');
  expect(() => assertLosslessJson({ a: Number.NaN })).toThrow('invalid-event');
  expect(() => assertLosslessJson({ a: Number.POSITIVE_INFINITY })).toThrow('invalid-event');
  expect(() => assertLosslessJson({ a: 1n })).toThrow('invalid-event');
  expect(() => assertLosslessJson({ a: () => 1 })).toThrow('invalid-event');
  expect(() => assertLosslessJson(new Date(0))).toThrow('invalid-event');
  const sparse = [1, , 3];
  expect(() => assertLosslessJson(sparse)).toThrow('invalid-event');
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  expect(() => assertLosslessJson(cyclic)).toThrow('invalid-event');
});

test('uses the caller code and a path in the message', () => {
  expect(() => assertLosslessJson({ a: undefined }, 'invalid-header', '$.risk')).toThrow(
    'invalid-header: $.risk.a',
  );
});

test('carries a stable error code', () => {
  const error = new SessionFormatError('invalid-header', 'bad');
  expect(error).toBeInstanceOf(Error);
  expect(error.name).toBe('SessionFormatError');
  expect(error.code).toBe('invalid-header');
  expect(error.message).toBe('invalid-header: bad');
});
