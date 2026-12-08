/**
 * catalog kind：目录状态/版本事件。
 *
 * 一次订阅先发一份 snapshot，之后只发 slot 事件与 revision；没有轮询。
 *
 * @module dsh-invest/host/mux/kinds/catalog
 */

import type { CatalogEvent } from '../../catalog/events.ts';
import type { CatalogService } from '../../catalog/service.ts';
import type { MuxPlanner } from '../broker.ts';
import type { MuxSink } from '../server.ts';

/** 构造参数。 */
export interface CatalogPlannerOptions {
  readonly service: CatalogService;
}

function badArgs(message: string): never {
  throw Object.assign(new Error(message), { code: 'bad-args' });
}

/** 解析 key。 */
function keyOf(raw: unknown): { slot?: string } {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) badArgs('catalog key 必须是对象');
  const row = raw as Record<string, unknown>;
  const slot = row['slot'];
  if (slot !== undefined && (typeof slot !== 'string' || slot.trim() === '')) {
    badArgs('slot 必须是非空字符串');
  }
  return slot === undefined ? {} : { slot: slot.trim() };
}

/**
 * 造 catalog 规划器。
 * @param options - service 与 events。
 * @returns MuxPlanner。
 */
export function createCatalogPlanner(options: CatalogPlannerOptions): MuxPlanner {
  return async (request) => {
    const key = keyOf(request.key);
    const identity = `catalog:${key.slot ?? 'all'}`;
    return {
      identity,
      delivery: 'latest',
      open: async (sink: MuxSink) => {
        sink.push({
          type: 'snapshot',
          revision: options.service.revision(),
          slots: options.service.slots(),
        });
        const stop = options.service.subscribe((event: CatalogEvent) => {
          if (key.slot !== undefined && event.type === 'slot' && event.slot !== key.slot) return;
          sink.push(event);
        });
        return { stop };
      },
    };
  };
}
