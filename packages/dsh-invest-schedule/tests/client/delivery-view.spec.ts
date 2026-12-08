// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/** 命中投递徽章：新记录按目标汇总，旧记录按单值回退。 */

import { describe, expect, it } from 'vitest';
import { hitDeliveryView } from '../../src/client/delivery-view.ts';

const t = (key: string): string => key;

describe('命中投递徽章', () => {
  it('空目标只记录；成功带消息 id；部分跳过带原因', () => {
    expect(hitDeliveryView({ deliveries: [] }, t)).toEqual({ tone: 'muted', label: 'hits.delivery.recorded' });
    expect(hitDeliveryView({
      deliveries: [{ agentSessionId: 'sess-1', status: 'delivered', messageId: 'msg-1' }],
    }, t)).toMatchObject({ tone: 'ok', label: 'hits.delivery.delivered', detail: 'msg-1' });
    expect(hitDeliveryView({
      deliveries: [
        { agentSessionId: 'sess-1', status: 'delivered', messageId: 'msg-1' },
        { agentSessionId: 'sess-2', status: 'skipped', reason: 'offline' },
      ],
    }, t)).toMatchObject({ tone: 'ok', detail: 'delivery.reason.offline' });
    expect(hitDeliveryView({
      deliveries: [{ agentSessionId: 'sess-2', status: 'skipped', reason: 'archived' }],
    }, t)).toMatchObject({ tone: 'muted', label: 'hits.delivery.skipped', detail: 'delivery.reason.archived' });
    expect(hitDeliveryView({
      deliveries: [{ agentSessionId: 'sess-2', status: 'failed', reason: 'boom' }],
    }, t)).toMatchObject({ tone: 'bad', label: 'hits.delivery.failed', detail: 'boom' });
  });

  it('旧记录的单值 delivery 仍能显示', () => {
    expect(hitDeliveryView({ delivery: 'inbox' }, t)).toEqual({ tone: 'muted', label: 'hits.delivery.recorded' });
    expect(hitDeliveryView({ delivery: 'host', deliveryRef: 'host-1' }, t))
      .toMatchObject({ tone: 'ok', label: 'hits.delivery.delivered', detail: 'host-1' });
    expect(hitDeliveryView({ delivery: 'failed', deliveryError: 'boom' }, t))
      .toMatchObject({ tone: 'bad', label: 'hits.delivery.failed', detail: 'boom' });
  });
});
