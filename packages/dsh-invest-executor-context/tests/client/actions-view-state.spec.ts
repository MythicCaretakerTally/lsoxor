// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import {
  getActionsViewState,
  resetActionsViewStateForTests,
  updateActionsViewState,
} from '../../src/client/actions-view-state.ts';

describe('上下文页签的会话级视觉状态', () => {
  it('按 session 隔离，未更新的 session 保持默认', () => {
    resetActionsViewStateForTests();
    updateActionsViewState('agent-1', { actionFilter: 'order.place', range: '5m', traceFilter: 'failed' });
    expect(getActionsViewState('agent-1')).toMatchObject({
      actionFilter: 'order.place', range: '5m', traceFilter: 'failed',
    });
    expect(getActionsViewState('agent-2')).toMatchObject({
      actionFilter: null, range: 'all', traceFilter: 'all',
    });
  });

  it('同 session 的 patch 合并而不丢其它字段', () => {
    resetActionsViewStateForTests();
    updateActionsViewState('agent-1', { query: 'chart', side: 'host' });
    updateActionsViewState('agent-1', { latencySort: 'name' });
    expect(getActionsViewState('agent-1')).toMatchObject({
      query: 'chart', side: 'host', latencySort: 'name',
    });
  });
});
