import { describe, expect, it } from 'vitest';
import { healthMap, healthOfMarket, impossibleForMarket, type HealthFacts } from '../../../src/host/lake/health.ts';
import type { Intent } from '../../../src/host/lake/intents.ts';
import { createMarket } from '../../../src/host/lake/market.ts';
import { ALWAYS_OPEN_CALENDAR } from '../../../src/shared/lake/driver.ts';

const NOW = Date.UTC(2026, 10, 5, 12, 0, 0);
const DAY = 86_400_000;

const market = createMarket({
  venue: 'binance',
  marketType: 'usdm',
  kinds: ['trade'],
  timeframes: ['5m', '1d'],

calendar: ALWAYS_OPEN_CALENDAR,
});

function intent(overrides: Partial<Intent> & Pick<Intent, 'id' | 'target'>): Intent {
  return {
    venue: 'binance',
    marketType: 'usdm',
    selector: { kind: 'list', symbols: ['BTCUSDT'], frozen: true },
    kinds: ['trade'],
    tfs: ['5m'],
    createdAt: NOW - DAY,
    ...overrides,
  } as Intent;
}

function facts(overrides: Partial<HealthFacts> = {}): HealthFacts {
  return {
    intents: { version: 1, revision: 1, intents: [] },
    suppressions: { version: 1, items: [] },
    completions: { version: 1, items: {} },
    attempts: [],
    readOnly: false,
    now: NOW,
    ...overrides,
  };
}

describe('lake market health', () => {
  it('follow 永不算待办：订阅市场不会永远显示回补中', () => {
    const follow = intent({ id: 'in_follow', target: { kind: 'follow', from: NOW - 30 * DAY } });
    const health = healthOfMarket(facts({
      intents: { version: 1, revision: 1, intents: [follow] },
    }), { venue: 'binance', marketType: 'usdm', market });
    expect(health.pendingJobs).toBe(0);
    expect(health.state).toBe('live');
  });

  it('已完成的一次性 Intent 不再计入待办', () => {
    const range = intent({ id: 'in_range', target: { kind: 'range', from: NOW - DAY, to: NOW } });
    const unfinished = intent({ id: 'in_open', target: { kind: 'range', from: NOW - DAY, to: NOW } });
    const health = healthOfMarket(facts({
      intents: { version: 1, revision: 1, intents: [range, unfinished] },
      done: new Set(['in_range']),
    }), { venue: 'binance', marketType: 'usdm', market });
    expect(health.pendingJobs).toBe(1);
    expect(health.state).toBe('backfilling');

    const finished = healthOfMarket(facts({
      intents: { version: 1, revision: 1, intents: [range] },
      done: new Set(['in_range']),
    }), { venue: 'binance', marketType: 'usdm', market });
    expect(finished.pendingJobs).toBe(0);
    expect(finished.state).toBe('idle');
  });

  it('lastClosedBar 取最晚（最粗）的周期：1d 不会把 5m 的滞后放大', () => {
    const health = healthOfMarket(facts(), { venue: 'binance', marketType: 'usdm', market });
    // 24x7 的 5m 最后一根已收盘 bar 就在 5 分钟前；取 min 会变成昨天的日线。
    expect(health.lastClosedBar).toBe(NOW - 5 * 60_000);
    expect(health.lagMs).toBe(5 * 60_000);
  });

  it('lastError 报驱动给的可读原因，退不回 code', () => {
    const health = healthOfMarket(facts({
      attempts: [{
        type: 'attempt',
        intentId: 'in_range',
        seriesId: 'binance:usdm:BTCUSDT:trade:5m',
        venue: 'binance', marketType: 'usdm',
        from: NOW - 3_600_000,
        to: NOW,
        at: NOW - 60_000,
        outcome: 'error',
        code: 'ENOTFOUND',
        message: 'getaddrinfo ENOTFOUND api.binance.com',
      }],
    }), { venue: 'binance', marketType: 'usdm', market });
    expect(health.lastError).toBe('getaddrinfo ENOTFOUND api.binance.com');
    expect(health.state).toBe('error');
  });

  it('核心出站层的暂时性失败不挂在市场卡上', () => {
    const health = healthOfMarket(facts({
      attempts: [{
        type: 'attempt',
        intentId: 'in_range',
        seriesId: 'binance:usdm:BTCUSDT:trade:5m',
        venue: 'binance', marketType: 'usdm',
        from: NOW - 3_600_000,
        to: NOW,
        at: NOW - 60_000,
        outcome: 'error',
        code: 'rate-limited',
        message: '上游请求正在退避，下一轮自动重试。',
      }],
    }), { venue: 'binance', marketType: 'usdm', market });
    // 一次端点冷却不是「这个市场坏了」；卡片不该把它当成 lastError 一直挂着。
    expect(health.lastError).toBeNull();
    expect(health.state).not.toBe('error');
  });

  it('所有 Intent 都暂停 → paused；无 Intent → idle', () => {
    const paused = intent({ id: 'in_paused', target: { kind: 'follow', from: NOW - DAY } });
    const health = healthOfMarket(facts({
      intents: { version: 1, revision: 1, intents: [paused] },
      suppressions: { version: 1, items: [{ scope: { kind: 'intent', intentId: 'in_paused' }, pausedAt: NOW }] },
    }), { venue: 'binance', marketType: 'usdm', market });
    expect(health.state).toBe('paused');
    expect(health.pendingJobs).toBe(0);

    expect(healthOfMarket(facts(), { venue: 'binance', marketType: 'usdm' }).state).toBe('idle');
    expect(healthOfMarket(facts(), { venue: 'binance', marketType: 'usdm' }).lastClosedBar).toBeNull();
  });

  it('healthMap 按 venue:marketType 给出同一份事实的投影', () => {
    const map = healthMap(facts(), [
      { venue: 'binance', marketType: 'usdm', market },
      { venue: 'binance', marketType: 'spot' },
    ]);
    expect([...map.keys()]).toEqual(['binance:usdm', 'binance:spot']);
    expect(map.get('binance:usdm')?.lastClosedBar).not.toBeNull();
    expect(map.get('binance:spot')?.lastClosedBar).toBeNull();
  });

  it('市场一件活都干不了的 Intent 不再算待办（否则市场永远回补中）', () => {
    // market 只有 trade × 1d/5m；1m 是它不支持的周期。
    expect(impossibleForMarket({ kinds: ['trade'], tfs: ['1m'] }, market)).toBe(true);
    expect(impossibleForMarket({ kinds: ['markPrice'], tfs: ['1d'] }, market)).toBe(true);
    expect(impossibleForMarket({ kinds: ['trade'], tfs: ['1d'] }, market)).toBe(false);
    // 市场未注册是 venue-unavailable，不在这里判「不可执行」。
    expect(impossibleForMarket({ kinds: ['trade'], tfs: ['1m'] }, undefined)).toBe(false);
  });
});
