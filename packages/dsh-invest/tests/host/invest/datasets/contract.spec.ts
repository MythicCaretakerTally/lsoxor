// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { canonicalParams, datasetErrorOf, datasetTopicKey, isDatasetId } from '../../../../src/shared/invest/dataset.ts';
import { FeedError } from '../../../../src/host/feed/index.ts';

/** 8 层容器（根算第 1 层），上限允许。 */
const DEPTH_8 = { a: { b: { c: { d: { e: { f: { g: { h: 1 } } } } } } } };
/** 9 层容器，比上限多一层。 */
const DEPTH_9 = { a: { b: { c: { d: { e: { f: { g: { h: { i: 1 } } } } } } } } };

describe('dataset contract', () => {
  it('sorts object keys recursively', () => {
    expect(canonicalParams({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
  });
  it('rejects non-JSON, too deep, and too large params', () => {
    expect(canonicalParams({ a: undefined })).toBeUndefined();
    expect(canonicalParams({ a: () => 1 })).toBeUndefined();
    expect(canonicalParams({ a: { b: { c: { d: { e: { f: { g: { h: { i: 1 } } } } } } } } })).toBeUndefined();
    expect(canonicalParams({ a: 'x'.repeat(2049) })).toBeUndefined();
  });
  it('builds the topic key', () => {
    expect(datasetTopicKey('ws', 'eastmoney:hot-stocks', { b: 1, a: 2 }))
      .toBe('ws\u0000dataset\u0000eastmoney:hot-stocks\u0000{"a":2,"b":1}');
  });
  it('keeps dataset and scene identities apart', () => {
    expect(datasetTopicKey('ws', 'market:global', {}, 'dataset'))
      .not.toBe(datasetTopicKey('ws', 'market:global', {}, 'scene'));
  });
  it('validates namespaced ids', () => {
    expect(isDatasetId('eastmoney:hot-stocks')).toBe(true);
    expect(isDatasetId('hot-stocks')).toBe(false);
    expect(isDatasetId('Eastmoney:Hot')).toBe(false);
  });
  it('maps provider errors to the client code table', () => {
    expect(datasetErrorOf(new FeedError('rate-limited', 'x'))).toBe('rate-limited');
    expect(datasetErrorOf(new FeedError('bad-args', 'x'))).toBe('bad-request');
    expect(datasetErrorOf(new FeedError('cancelled', 'x'))).toBe('bad-request');
    expect(datasetErrorOf(new Error('x'))).toBe('upstream-error');
  });

  it('counts UTF-8 bytes, not UTF-16 code units, against the params cap', () => {
    // 700 个汉字 = 2100 字节 + JSON 外壳，超 2048；按 `.length` 只有 708，会被误放行。
    expect(canonicalParams({ a: '中'.repeat(700) })).toBeUndefined();
    expect(canonicalParams({ a: '中'.repeat(600) })).toBeTypeOf('string');
  });
  it('accepts depth 8 and rejects depth 9', () => {
    expect(canonicalParams(DEPTH_8)).toBeTypeOf('string');
    expect(canonicalParams(DEPTH_9)).toBeUndefined();
  });
  it('rejects an array or a non-JSON object as the params root', () => {
    expect(canonicalParams([1])).toBeUndefined();
    expect(canonicalParams({ a: new Date(0) })).toBeUndefined();
  });
  it('returns undefined instead of throwing when reading the params throws', () => {
    const throws = {
      get limit(): number {
        throw new Error('boom');
      },
    };
    expect(() => canonicalParams(throws)).not.toThrow();
    expect(canonicalParams(throws)).toBeUndefined();
  });
  it('returns undefined instead of throwing for a revoked proxy root', () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    expect(canonicalParams(proxy)).toBeUndefined();
  });

  it('treats absent params as an empty object in the topic key', () => {
    // 布局 dataset 的自然写法是 `{}`；缺省 / null / {} 是同一份数据，不能各开一条上游。
    expect(datasetTopicKey('ws', 'x:y', undefined)).toBe(datasetTopicKey('ws', 'x:y', {}));
    expect(datasetTopicKey('ws', 'x:y', null)).toBe(datasetTopicKey('ws', 'x:y', {}));
  });

  it('maps structurally coded errors without instanceof', () => {
    expect(datasetErrorOf({ code: 'bad-args' })).toBe('bad-request');
    expect(datasetErrorOf({ code: 'not-covered' })).toBe('not-covered');
  });
  it('does not walk Object.prototype when mapping codes', () => {
    for (const code of ['__proto__', 'constructor', 'toString']) {
      expect(datasetErrorOf({ code })).toBe('upstream-error');
    }
  });
  it('treats a throwing code getter as upstream-error', () => {
    const error = {
      get code(): string {
        throw new Error('boom');
      },
    };
    expect(datasetErrorOf(error)).toBe('upstream-error');
  });
});
