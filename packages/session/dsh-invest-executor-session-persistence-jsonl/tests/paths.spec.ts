// free signals: https://194-242-56-10.sslip.io/m/gh
import { expect, test } from 'vitest';
import { resolve } from 'node:path';
import { encodePathSegment, sessionDirectory, sessionFile } from '../src/paths.ts';

test('encodes ids injectively into one safe segment', () => {
  expect(encodePathSegment('a/b')).toBe('a%2Fb');
  expect(encodePathSegment('a%2Fb')).toBe('a%252Fb');
  expect(encodePathSegment('a/b')).not.toBe(encodePathSegment('a%2Fb'));
  expect(encodePathSegment('  ')).toBe('%20%20');
});

test('builds the documented layout', () => {
  expect(sessionDirectory('/r', 'es_1')).toBe('/r/es_1');
  // 全局实盘会话：根目录就叫 live，不再多一层 live/live。
  expect(sessionDirectory('/home/x/.dsh/invest/live', 'live')).toBe('/home/x/.dsh/invest/live');
  expect(sessionFile('/r/es_1')).toBe('/r/es_1/session.jsonl');
});

test('rejects empty and traversal-shaped ids', () => {
  expect(() => sessionDirectory('/r', '')).toThrow('invalid-id');
  expect(() => sessionDirectory('/r', '../x')).toThrow('invalid-id');
  expect(() => sessionDirectory('/r', 'a/b')).toThrow('invalid-id');
  expect(() => sessionDirectory('/r', 'a\\b')).toThrow('invalid-id');
  expect(() => sessionDirectory('/r', 'a\u0000b')).toThrow('invalid-id');
  expect(() => sessionDirectory('/r', 'a..b')).toThrow('invalid-id');
});

test('rejects a relative root', () => {
  expect(() => sessionDirectory('relative', 'es_1')).toThrow('invalid-root');
});

test('accepts the current platform absolute root', () => {
  expect(sessionDirectory(resolve('abs-root'), 'es_1')).toBe(resolve('abs-root', 'es_1'));
});

test.skipIf(process.platform !== 'win32')('accepts a Windows drive-letter root', () => {
  expect(sessionDirectory('C:\\r', 'es_1')).toBe('C:\\r\\es_1');
});
