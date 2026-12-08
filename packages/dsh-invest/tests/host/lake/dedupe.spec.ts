// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { dedupeIntent, type DedupeFacts } from '../../../src/host/lake/dedupe.ts';
import type { Intent, Selector, Target } from '../../../src/host/lake/intents.ts';

const NONE: DedupeFacts = { doneIds: new Set(), suppressedIds: new Set(), now: 1 };

function selector(symbols: readonly string[]): Selector {
  return { kind: 'list', symbols, frozen: true };
}

function intent(id: string, target: Target, symbols: readonly string[], createdAt = 1): Intent {
  return {
    id,
    venue: 'binance',
    marketType: 'spot',
    target,
    selector: selector(symbols),
    kinds: ['trade'],
    tfs: ['1d'],
    createdAt,
  };
}

function request(target: Target, symbols: readonly string[]): Parameters<typeof dedupeIntent>[1] {
  return { venue: 'binance', marketType: 'spot', kinds: ['trade'], tfs: ['1d'], target, symbols };
}

describe('lake dedupe', () => {
  it('窗口被已有 Intent 包住 → 复用', () => {
    const existing = intent('in_1', { kind: 'range', from: 0, to: 100 }, ['BTCUSDT']);
    expect(dedupeIntent([existing], request({ kind: 'range', from: 10, to: 90 }, ['BTCUSDT']), NONE))
      .toEqual({ kind: 'reuse', intent: existing });
  });

  it('已 done 的窗口覆盖新请求 → 也复用（数据已经在了）', () => {
    const existing = intent('in_done', { kind: 'range', from: 0, to: 100 }, ['BTCUSDT']);
    const facts: DedupeFacts = { doneIds: new Set(['in_done']), suppressedIds: new Set(), now: 1 };
    expect(dedupeIntent([existing], request({ kind: 'range', from: 10, to: 90 }, ['BTCUSDT']), facts).kind)
      .toBe('reuse');
  });

  it('已有标的集合是超集 → 复用', () => {
    const existing = intent('in_1', { kind: 'range', from: 0, to: 100 }, ['BTCUSDT', 'ETHUSDT']);
    expect(dedupeIntent([existing], request({ kind: 'range', from: 10, to: 90 }, ['BTCUSDT']), NONE).kind)
      .toBe('reuse');
  });

  it('同标的、窗口更大 → 新建（不扩展运行/已结算的窗口）', () => {
    const existing = intent('in_1', { kind: 'range', from: 0, to: 100 }, ['BTCUSDT']);
    expect(dedupeIntent([existing], request({ kind: 'range', from: 80, to: 200 }, ['BTCUSDT']), NONE).kind)
      .toBe('create');
  });

  it('标的多了 → 新建', () => {
    const existing = intent('in_1', { kind: 'range', from: 0, to: 100 }, ['BTCUSDT']);
    expect(dedupeIntent([existing], request({ kind: 'range', from: 10, to: 90 }, ['BTCUSDT', 'ETHUSDT']), NONE).kind)
      .toBe('create');
  });

  it('done 的 Intent 不扩展窗口（不重开已结算任务）', () => {
    const existing = intent('in_done', { kind: 'range', from: 0, to: 100 }, ['BTCUSDT']);
    const facts: DedupeFacts = { doneIds: new Set(['in_done']), suppressedIds: new Set(), now: 1 };
    expect(dedupeIntent([existing], request({ kind: 'range', from: 80, to: 200 }, ['BTCUSDT']), facts).kind)
      .toBe('create');
  });

  it('被暂停的 Intent 不作为合并目标', () => {
    const existing = intent('in_paused', { kind: 'range', from: 0, to: 100 }, ['BTCUSDT']);
    const facts: DedupeFacts = { doneIds: new Set(), suppressedIds: new Set(['in_paused']), now: 1 };
    expect(dedupeIntent([existing], request({ kind: 'range', from: 10, to: 90 }, ['BTCUSDT']), facts).kind)
      .toBe('create');
  });

  it('latest / follow：同标的从更早开始 → 复用；更晚 → 新建', () => {
    const latest = intent('in_latest', { kind: 'latest', from: 0 }, ['BTCUSDT']);
    expect(dedupeIntent([latest], request({ kind: 'latest', from: 10 }, ['BTCUSDT']), NONE).kind).toBe('reuse');
    expect(dedupeIntent([latest], request({ kind: 'latest', from: -10 }, ['BTCUSDT']), NONE).kind).toBe('create');

    const follow = intent('in_follow', { kind: 'follow', from: 0 }, ['BTCUSDT']);
    expect(dedupeIntent([follow], request({ kind: 'follow', from: 10 }, ['BTCUSDT']), NONE).kind).toBe('reuse');
  });
});
