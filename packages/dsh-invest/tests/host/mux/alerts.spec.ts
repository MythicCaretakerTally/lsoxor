/** mux `alerts` kind：key 归一、身份与事件帧转发。 */

import { describe, expect, it } from 'vitest';
import { alertIdentity, createAlertsPlanner, normalizeAlertKey } from '../../../src/host/mux/kinds/alerts.ts';
import { createInvestAlertStream } from '../../../src/host/invest/alerts.ts';

const SIGNAL = new AbortController().signal;

function sinkOf() {
  const frames: unknown[] = [];
  return {
    frames,
    sink: {
      push(payload: unknown) { frames.push(payload); return true; },
      status() {},
      error() {},
    },
  };
}

describe('mux alerts kind', () => {
  it('key 归一与 identity', () => {
    expect(normalizeAlertKey(undefined)).toEqual({});
    expect(normalizeAlertKey({ alertId: ' a ' })).toEqual({ alertId: 'a' });
    expect(() => normalizeAlertKey({ alertId: '' })).toThrow();
    expect(alertIdentity({})).toBe('alerts\u0000*');
    expect(alertIdentity({ alertId: 'a' })).toBe('alerts\u0000a');
  });

  it('planner 订阅事件流并按 key 过滤', async () => {
    const stream = createInvestAlertStream();
    const planner = createAlertsPlanner({ stream: () => stream });
    const { sink, frames } = sinkOf();
    const plan = await planner({ kind: 'alerts', key: { alertId: 'a' }, sink, signal: SIGNAL } as never);
    const handle = await plan.open(sink);
    stream.publish({ type: 'hit', alertId: 'a', at: 't', payload: { n: 1 } });
    stream.publish({ type: 'hit', alertId: 'b', at: 't', payload: { n: 2 } });
    expect(frames).toEqual([{ type: 'hit', alertId: 'a', at: 't', payload: { n: 1 } }]);
    handle.stop();
    stream.publish({ type: 'hit', alertId: 'a', at: 't2', payload: { n: 3 } });
    expect(frames).toHaveLength(1);
  });

  it('事件流缺席时 not-covered', async () => {
    const planner = createAlertsPlanner({ stream: () => undefined });
    await expect(planner({ kind: 'alerts', key: {}, sink: sinkOf().sink, signal: SIGNAL } as never))
      .rejects.toMatchObject({ code: 'not-covered' });
  });
});
