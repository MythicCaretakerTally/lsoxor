// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * mux 线协议：每种帧的合法形状、每一种畸形输入都必须被拒绝。
 *
 * 这一层的错法在测试里看不出来：多认一个字段、少校验一个类型，两端都「跑得通」，
 * 直到线上出现一条把 `payload` 当对象用的帧。所以用例是**表驱动**的：一个合法帧
 * 一条、相邻的每个畸形变体各一条。
 * @module tests/shared/mux/wire
 */

import { describe, expect, test } from 'vitest';
import {
  KIND_IDS,
  kindOfSubId,
  parseClientFrame,
  parseHostFrame,
  serializeClientFrame,
  serializeHostFrame,
  subIdOf,
  type ClientFrame,
  type HostFrame,
} from '../../../src/shared/mux/wire.ts';
import { DEFAULT_MUX_LIMITS, MUX_PROTOCOL } from '../../../src/shared/mux/limits.ts';

/** 合法帧 → 期望解析结果（`undefined` 表示必须被拒）。 */
function asJson(value: unknown): string {
  return JSON.stringify(value);
}

describe('订阅 id 的结构', () => {
  test('前缀就是 kind，后缀必须非空', () => {
    expect(kindOfSubId('bars:abc')).toBe('bars');
    expect(kindOfSubId('exec-journal:1')).toBe('exec-journal');
    expect(kindOfSubId('dataset:ths:hot-list')).toBe('dataset');
  });

  test('没有前缀 / 空前缀 / 空后缀 / 未知 kind 都是无效 id', () => {
    expect(kindOfSubId('bars')).toBeUndefined();
    expect(kindOfSubId(':abc')).toBeUndefined();
    expect(kindOfSubId('bars:')).toBeUndefined();
    expect(kindOfSubId('unknown:abc')).toBeUndefined();
  });

  test('subIdOf 与 kindOfSubId 互逆', () => {
    for (const kind of KIND_IDS) {
      expect(kindOfSubId(subIdOf(kind, 'x1'))).toBe(kind);
    }
  });
});

describe('客户端帧', () => {
  const cases: Array<[string, unknown, ClientFrame | undefined]> = [
    [
      'hello 完整',
      { ch: 'hello', protocol: 1, revision: 'r1', sessionId: 's1', wants: ['bars'] },
      { ch: 'hello', protocol: 1, revision: 'r1', sessionId: 's1', wants: ['bars'] },
    ],
    [
      'hello 最简（无会话、无 wants）',
      { ch: 'hello', protocol: 1, revision: 'r1' },
      { ch: 'hello', protocol: 1, revision: 'r1' },
    ],
    ['hello 缺 protocol', { ch: 'hello', revision: 'r1' }, undefined],
    ['hello revision 为空', { ch: 'hello', protocol: 1, revision: '' }, undefined],
    ['hello wants 含未知 kind', { ch: 'hello', protocol: 1, revision: 'r1', wants: ['nope'] }, undefined],
    [
      'sub 带 schemaVersion',
      { ch: 'sub', id: 'dataset:x', kind: 'dataset', key: { id: 'a:b' }, schemaVersion: 2 },
      { ch: 'sub', id: 'dataset:x', kind: 'dataset', key: { id: 'a:b' }, schemaVersion: 2 },
    ],
    [
      'sub 最简',
      { ch: 'sub', id: 'bars:x', kind: 'bars', key: {} },
      { ch: 'sub', id: 'bars:x', kind: 'bars', key: {} },
    ],
    ['sub 未知 kind', { ch: 'sub', id: 'nope:x', kind: 'nope', key: {} }, undefined],
    ['sub id 为空', { ch: 'sub', id: '', kind: 'bars', key: {} }, undefined],
    ['sub schemaVersion 为 0', { ch: 'sub', id: 'dataset:x', kind: 'dataset', key: {}, schemaVersion: 0 }, undefined],
    ['unsub', { ch: 'unsub', id: 'bars:x' }, { ch: 'unsub', id: 'bars:x' }],
    ['unsub 缺 id', { ch: 'unsub' }, undefined],
    ['refresh', { ch: 'refresh', id: 'bars:x' }, { ch: 'refresh', id: 'bars:x' }],
    ['res ok', { ch: 'res', id: 'r1', ok: true, result: 42 }, { ch: 'res', id: 'r1', ok: true, result: 42 }],
    [
      'res 失败',
      { ch: 'res', id: 'r1', ok: false, code: 'bad-args', message: 'nope' },
      { ch: 'res', id: 'r1', ok: false, code: 'bad-args', message: 'nope' },
    ],
    ['res 失败缺 code', { ch: 'res', id: 'r1', ok: false, message: 'nope' }, undefined],
    [
      'page 完整',
      { ch: 'page', path: '/chart', paths: ['/chart'], actions: [{ name: 'a' }], indicatorEngines: [], epoch: 3 },
      { ch: 'page', path: '/chart', paths: ['/chart'], actions: [{ name: 'a' }], indicatorEngines: [], epoch: 3 },
    ],
    [
      'page 最简（只有 path 与 epoch）',
      { ch: 'page', path: '/chart', epoch: 3 },
      { ch: 'page', path: '/chart', paths: [], actions: [], indicatorEngines: [], epoch: 3 },
    ],
    [
      'page not-ready',
      { ch: 'page', path: '/chart', epoch: 3, ready: false },
      { ch: 'page', path: '/chart', paths: [], actions: [], indicatorEngines: [], epoch: 3, ready: false },
    ],
    ['page 缺 path', { ch: 'page', epoch: 3 }, undefined],
    ['page epoch 不是数字', { ch: 'page', path: '/chart', epoch: '3' }, undefined],
    ['page paths 含非字符串', { ch: 'page', path: '/chart', epoch: 3, paths: [1] }, undefined],
    ['page ready 不是布尔', { ch: 'page', path: '/chart', epoch: 3, ready: 'yes' }, undefined],
  ];

  test.each(cases)('%s', (_name, input, expected) => {
    expect(parseClientFrame(asJson(input))).toEqual(expected);
  });

  test('非法 JSON、数组、未知 ch 一律 undefined', () => {
    expect(parseClientFrame('{')).toBeUndefined();
    expect(parseClientFrame('[]')).toBeUndefined();
    expect(parseClientFrame('null')).toBeUndefined();
    expect(parseClientFrame('{"ch":"nope"}')).toBeUndefined();
  });

  test('ping 不需要字段，pong 也是', () => {
    expect(parseClientFrame('{"ch":"ping"}')).toEqual({ ch: 'ping' });
    expect(parseHostFrame('{"ch":"pong"}')).toEqual({ ch: 'pong' });
  });

  test('序列化 → 解析是等价的', () => {
    const frame: ClientFrame = { ch: 'sub', id: 'bars:x', kind: 'bars', key: { venue: 'binance' } };
    expect(parseClientFrame(serializeClientFrame(frame))).toEqual(frame);
  });
});

describe('宿主帧', () => {
  const ready: HostFrame = {
    ch: 'ready',
    protocol: MUX_PROTOCOL,
    epoch: 1,
    kinds: [],
    limits: DEFAULT_MUX_LIMITS,
  };

  test('ready 空目录', () => {
    expect(parseHostFrame(asJson(ready))).toEqual(ready);
  });

  test('ready 带 kind', () => {
    const frame: HostFrame = {
      ...ready,
      kinds: [{ id: 'bars', title: { zh: 'K 线', en: 'Bars' }, key: 'structured', delivery: 'journal', version: 1 }],
    };
    expect(parseHostFrame(asJson(frame))).toEqual(frame);
  });

  test('ready 的畸形变体', () => {
    expect(parseHostFrame(asJson({ ...ready, protocol: '1' }))).toBeUndefined();
    expect(parseHostFrame(asJson({ ...ready, kinds: [{ id: 'bars' }] }))).toBeUndefined();
    expect(parseHostFrame(asJson({ ...ready, limits: null }))).toBeUndefined();
  });

  test('ack / status / err / req', () => {
    expect(parseHostFrame(asJson({ ch: 'ack', id: 'bars:x', mode: 'stream', version: 1 })))
      .toEqual({ ch: 'ack', id: 'bars:x', mode: 'stream', version: 1 });
    expect(parseHostFrame(asJson({ ch: 'ack', id: 'bars:x', mode: 'nope' }))).toBeUndefined();
    expect(parseHostFrame(asJson({ ch: 'status', state: 'live' }))).toEqual({ ch: 'status', state: 'live' });
    expect(parseHostFrame(asJson({ ch: 'status', id: 'bars:x', state: 'down' })))
      .toEqual({ ch: 'status', id: 'bars:x', state: 'down' });
    expect(parseHostFrame(asJson({ ch: 'status', id: 'bars:x', state: 'stale' }))).toBeUndefined();
    expect(parseHostFrame(asJson({
      ch: 'err', id: 'bars:x', code: 'rate-limited', message: '慢点', retryable: true, details: { retryAfterMs: 1000 },
    }))).toEqual({
      ch: 'err', id: 'bars:x', code: 'rate-limited', message: '慢点', retryable: true, details: { retryAfterMs: 1000 },
    });
    expect(parseHostFrame(asJson({ ch: 'err', code: 'internal', message: 'x' })))
      .toEqual({ ch: 'err', code: 'internal', message: 'x' });
    expect(parseHostFrame(asJson({ ch: 'req', id: 'r1', action: 'chart.snapshot', args: {} })))
      .toEqual({ ch: 'req', id: 'r1', action: 'chart.snapshot', args: {} });
    expect(parseHostFrame(asJson({ ch: 'req', id: 'r1' }))).toBeUndefined();
  });

  test('frame 的序号与两个旧值标记', () => {
    expect(parseHostFrame(asJson({ ch: 'frame', id: 'bars:x', seq: 1, payload: { close: 1 } })))
      .toEqual({ ch: 'frame', id: 'bars:x', seq: 1, payload: { close: 1 } });
    expect(parseHostFrame(asJson({
      ch: 'frame', id: 'bars:x', seq: 2, payload: null, asOf: 1, stale: true, replay: true,
    }))).toEqual({ ch: 'frame', id: 'bars:x', seq: 2, payload: null, asOf: 1, stale: true, replay: true });
    expect(parseHostFrame(asJson({ ch: 'frame', id: 'bars:x', payload: 1 }))).toBeUndefined();
    expect(parseHostFrame(asJson({ ch: 'frame', id: 'bars:x', seq: '1', payload: 1 }))).toBeUndefined();
  });

  test('evt 三种 topic', () => {
    expect(parseHostFrame(asJson({ ch: 'evt', topic: 'navigate', path: 'chart', sessionId: 's1' })))
      .toEqual({ ch: 'evt', topic: 'navigate', path: 'chart', sessionId: 's1' });
    expect(parseHostFrame(asJson({ ch: 'evt', topic: 'display', action: 'chart.set_symbol' })))
      .toEqual({ ch: 'evt', topic: 'display', action: 'chart.set_symbol' });
    expect(parseHostFrame(asJson({ ch: 'evt', topic: 'view', kind: 'chart', params: { a: 1 } })))
      .toEqual({ ch: 'evt', topic: 'view', kind: 'chart', params: { a: 1 } });
    expect(parseHostFrame(asJson({ ch: 'evt', topic: 'navigate' }))).toBeUndefined();
  });

  test('序列化 → 解析是等价的', () => {
    const frame: HostFrame = { ch: 'status', state: 'retrying' };
    expect(parseHostFrame(serializeHostFrame(frame))).toEqual(frame);
  });
});
