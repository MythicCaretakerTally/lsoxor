// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `user.action` 白名单与包装:哪些写操作算「用户关键动作」,以及状态/耗时怎么落。
 *
 * 白名单本身就是契约:新增端点不会自动获得埋点 —— 所以这里把「埋」与「不埋」
 * 都钉住,尤其是**自动保存**与**下单**这两个高频/有权威记录的例外。
 * @module tests/host/observability/actions
 */

import { describe, expect, it } from 'vitest';
import {
  ACTION_EVENT,
  actionOf,
  routeOfAction,
  trackHttpActions,
} from '../../../src/host/observability/actions.ts';

/** 收集事件。 */
function collector(): {
  emit: (name: string, fields: Record<string, unknown>) => void;
  events: Array<{ name: string; fields: Record<string, unknown> }>;
} {
  const events: Array<{ name: string; fields: Record<string, unknown> }> = [];
  return { emit: (name, fields) => { events.push({ name, fields }); }, events };
}

describe('动作白名单', () => {
  it('关键写操作有名字', () => {
    expect(actionOf('POST', '/charts')).toBe('chart.create');
    expect(actionOf('PUT', '/charts/active')).toBe('chart.switch');
    expect(actionOf('PATCH', '/charts/abc')).toBe('chart.rename');
    expect(actionOf('DELETE', '/charts/abc')).toBe('chart.delete');
    expect(actionOf('PUT', '/charts/abc')).toBe('chart.replace');
    expect(actionOf('PUT', '/watchlist')).toBe('watchlist.save');
    expect(actionOf('POST', '/watchlist')).toBe('watchlist.save');
    expect(actionOf('PUT', '/settings')).toBe('settings.save');
    expect(actionOf('PUT', '/onboarding')).toBe('onboarding.save');
    expect(actionOf('POST', '/actions/chart.list')).toBe('action.http');
    expect(actionOf('POST', '/trading/backtest/run')).toBe('trading.backtest');
    expect(actionOf('POST', '/trading/sessions')).toBe('trading.session');
    expect(actionOf('POST', '/trading/sessions/session-1/start')).toBe('trading.session.start');
    expect(actionOf('POST', '/trading/sessions/session-1/pause')).toBe('trading.session.pause');
    expect(actionOf('POST', '/trading/sessions/session-1/stop')).toBe('trading.session.stop');
    expect(actionOf('POST', '/trading/sessions/session-1/resume')).toBe('trading.session.resume');
    expect(actionOf('POST', '/trading/sessions/session-1/kill-switch')).toBe('trading.kill-switch');
    expect(actionOf('POST', '/trading/sessions/session-1/unknown')).toBeUndefined();
    expect(actionOf('POST', '/trading/strategies')).toBe('trading.strategy.create');
    expect(actionOf('POST', '/trading/accounts')).toBe('trading.account.create');
  });

  it('读与高频写不埋', () => {
    expect(actionOf('GET', '/charts')).toBeUndefined();
    expect(actionOf('HEAD', '/watchlist')).toBeUndefined();
    // 图表文档自动保存:跟着每一次编辑发生。
    expect(actionOf('POST', '/charts/abc')).toBeUndefined();
    // 下单:交易流水里已有权威记录。
    expect(actionOf('POST', '/trading/orders')).toBeUndefined();
    expect(actionOf('DELETE', '/trading/protective-orders/1')).toBeUndefined();
  });

  it('路由归一去掉前缀与 query', () => {
    expect(routeOfAction('/dsh-invest/charts/abc?x=1', '/dsh-invest')).toBe('/charts/abc');
    expect(routeOfAction('/dsh-invest', '/dsh-invest')).toBe('/');
    expect(routeOfAction(undefined, '/dsh-invest')).toBe('/');
    expect(routeOfAction('/watchlist', '/dsh-invest')).toBe('/watchlist');
  });
});

describe('跟踪包装', () => {
  it('命中白名单时发一条,带动作/状态/耗时', async () => {
    const { emit, events } = collector();
    let clock = 1_000;
    const handler = trackHttpActions(
      async (_req, res) => { res.statusCode = 201; },
      { prefix: '/dsh-invest', emit, now: () => clock },
    );
    const pending = handler({ method: 'POST', url: '/dsh-invest/charts' }, { statusCode: 0 });
    clock = 1_042;
    await pending;

    expect(events).toEqual([{
      name: ACTION_EVENT,
      fields: { action: 'chart.create', ok: true, status: 201, ms: 42 },
    }]);
  });

  it('把请求头里的 traceparent 带进事件字段;没有头时不出现该字段', async () => {
    const { emit, events } = collector();
    const handler = trackHttpActions(
      async (_req, res) => { res.statusCode = 200; },
      { prefix: '/dsh-invest', emit, now: () => 0 },
    );
    await handler({
      method: 'POST',
      url: '/dsh-invest/charts',
      headers: { traceparent: `00-${'a'.repeat(32)}-${'b'.repeat(16)}-01` },
    }, { statusCode: 0 });
    expect(events[0]?.fields).toMatchObject({ traceparent: `00-${'a'.repeat(32)}-${'b'.repeat(16)}-01` });

    await handler({ method: 'POST', url: '/dsh-invest/charts' }, { statusCode: 0 });
    expect(events[1]?.fields).not.toHaveProperty('traceparent');
  });

  it('不在白名单时照常执行、不发事件', async () => {
    const { emit, events } = collector();
    let ran = 0;
    const handler = trackHttpActions(
      async () => { ran += 1; },
      { prefix: '/dsh-invest', emit },
    );
    await handler({ method: 'GET', url: '/dsh-invest/charts' }, { statusCode: 200 });
    expect(ran).toBe(1);
    expect(events).toEqual([]);
  });

  it('同步处理器也会落一条', () => {
    const { emit, events } = collector();
    const handler = trackHttpActions(
      (_req, res) => { res.statusCode = 204; },
      { prefix: '/dsh-invest', emit, now: () => 0 },
    );
    handler({ method: 'PUT', url: '/settings' }, { statusCode: 0 });
    expect(events).toEqual([{
      name: ACTION_EVENT,
      fields: { action: 'settings.save', ok: true, status: 204, ms: 0 },
    }]);
  });

  it('处理器抛错时发一条 ok:false,异常原样抛出', async () => {
    const { emit, events } = collector();
    const handler = trackHttpActions(
      async (_req, res) => { res.statusCode = 500; throw new Error('boom'); },
      { prefix: '/dsh-invest', emit, now: () => 0 },
    );
    await expect(handler({ method: 'PUT', url: '/settings' }, { statusCode: 0 })).rejects.toThrow('boom');
    expect(events).toHaveLength(1);
    expect(events[0]?.fields).toMatchObject({ ok: false, status: 500 });
  });
});
