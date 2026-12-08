// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * mux `outbox` kind：把宿主 outbox 的新消息与读状态接成一条 journal 订阅。
 *
 * 不开上游连接、不补发历史：历史由 `GET /dsh-invest/outbox` 提供。这里只做一条
 * 广播流，浏览器拿它更新 IndexedDB 与 toast。
 *
 * @module dsh-invest/host/mux/kinds/outbox
 */

import type { OutboxEvent, InvestOutboxService } from '../../../shared/invest/outbox.ts';
import type { KindInfo } from '../../../shared/mux/wire.ts';
import type { MuxPlanner } from '../broker.ts';
import type { MuxSink } from '../server.ts';

/** 目录项。 */
export const OUTBOX_KIND_INFO: KindInfo = {
  id: 'outbox',
  title: { zh: '消息', en: 'Messages' },
  key: 'structured',
  delivery: 'journal',
  version: 1,
};

/** 订阅身份；没有 key。 */
export const OUTBOX_IDENTITY = 'outbox\u0000all';

/** 构造参数。 */
export interface OutboxPlannerOptions {
  readonly service: () => InvestOutboxService | undefined;
}

/**
 * 造 `outbox` planner。
 * @param options - 惰性取服务：outbox 与 mux 的装配顺序不受约束。
 * @returns planner。
 */
export function createOutboxPlanner(options: OutboxPlannerOptions): MuxPlanner {
  return async () => {
    const service = options.service();
    if (service === undefined) {
      throw Object.assign(new Error('outbox 未就绪'), { code: 'not-covered' });
    }
    return {
      identity: OUTBOX_IDENTITY,
      delivery: 'journal',
      open: async (sink: MuxSink) => {
        const off = service.subscribe((event: OutboxEvent) => { sink.push(event); });
        return {
          stop: off,
          mode: 'stream' as const,
          delivery: 'journal' as const,
        };
      },
    };
  };
}
