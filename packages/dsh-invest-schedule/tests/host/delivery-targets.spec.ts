// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 投递目标归一化：新列表优先，旧记录的 delivery + sessionId 只作解码回退。
 */

import { describe, expect, it } from 'vitest';
import { eventTargetsOf, type EventWatchSpec } from '../../src/shared/event-alert.ts';
import { priceTargetsOf } from '../../src/shared/price-alert.ts';
import { normalizeAgentSessionIds } from '../../src/shared/delivery.ts';

function spec(overrides: Partial<EventWatchSpec> = {}): EventWatchSpec {
  return {
    title: '事件', query: '业绩预增', every: 60_000, lookbackMs: 86_400_000,
    ...overrides,
  };
}

describe('投递目标', () => {
  it('新列表优先，空数组不落回旧字段', () => {
    expect(eventTargetsOf(spec({ agentSessionIds: [] }), 'sess-legacy')).toEqual([]);
    expect(eventTargetsOf(spec({ agentSessionIds: ['sess-2'] }), 'sess-legacy')).toEqual(['sess-2']);
    expect(priceTargetsOf({ agentSessionIds: [], delivery: 'host', sessionId: 'sess-legacy' })).toEqual([]);
    expect(priceTargetsOf({ agentSessionIds: ['sess-2'], delivery: 'host', sessionId: 'sess-legacy' })).toEqual(['sess-2']);
  });

  it('旧记录只有 host + sessionId 时回退到创建者会话', () => {
    expect(eventTargetsOf(spec({ delivery: 'host' }), 'sess-1')).toEqual(['sess-1']);
    expect(eventTargetsOf(spec({ delivery: 'inbox' }), 'sess-1')).toEqual([]);
    expect(priceTargetsOf({ delivery: 'host', sessionId: 'sess-1' })).toEqual(['sess-1']);
    expect(priceTargetsOf({ delivery: 'inbox', sessionId: 'sess-1' })).toEqual([]);
  });

  it('去重、去空白、保持顺序', () => {
    expect(normalizeAgentSessionIds([' sess-1 ', 'sess-1', '', 'sess-2'])).toEqual(['sess-1', 'sess-2']);
  });
});
