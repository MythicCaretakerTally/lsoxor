/** 预警事件流：过滤、多订阅与停止。 */

import { describe, expect, it } from 'vitest';
import { createInvestAlertStream } from '../../../src/host/invest/alerts.ts';

const EVENT = (alertId: string, type: 'hit' | 'changed' | 'status' = 'hit') => ({
  type,
  alertId,
  at: '2026-12-06T00:00:00.000Z',
  payload: {},
});

describe('investAlertStream', () => {
  it('空 key 收全部，alertId 只收自己', () => {
    const stream = createInvestAlertStream();
    const all: string[] = [];
    const one: string[] = [];
    stream.subscribe({}, (event) => { all.push(event.alertId); });
    stream.subscribe({ alertId: 'alert-1' }, (event) => { one.push(event.alertId); });
    expect(stream.publish(EVENT('alert-1'))).toBe(2);
    expect(stream.publish(EVENT('alert-2'))).toBe(1);
    expect(all).toEqual(['alert-1', 'alert-2']);
    expect(one).toEqual(['alert-1']);
  });

  it('停止后不再收，监听器抛错不影响别人', () => {
    const stream = createInvestAlertStream();
    const seen: string[] = [];
    stream.subscribe({ alertId: 'alert-1' }, () => { throw new Error('boom'); });
    const handle = stream.subscribe({ alertId: 'alert-1' }, (event) => { seen.push(event.alertId); });
    expect(stream.publish(EVENT('alert-1'))).toBe(1);
    handle.stop();
    expect(stream.publish(EVENT('alert-1'))).toBe(0);
    expect(seen).toEqual(['alert-1']);
  });
});
