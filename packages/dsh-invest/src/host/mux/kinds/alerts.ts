// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * mux `alerts` kind：把 core 的预警事件流接成一条 journal 订阅。
 *
 * 不开上游连接：schedule 在命中/变更/状态转换时 publish 到
 * `ctx.investAlertStream`，这里只做 key 归一、身份与 sink 转发。同一 key 的
 * 浏览器/agent 引用由 broker 计数，所以这里不需要引用计数或宽限。
 *
 * @module dsh-invest/host/mux/kinds/alerts
 */

import type { InvestAlertStream } from '../../../shared/invest/alerts.ts';
import type { KindInfo } from '../../../shared/mux/wire.ts';
import type { MuxPlanner } from '../broker.ts';
import type { MuxSink } from '../server.ts';

/** 目录项。 */
export const ALERTS_KIND_INFO: KindInfo = {
  id: 'alerts',
  title: { zh: '预警事件', en: 'Alert events' },
  key: 'structured',
  delivery: 'journal',
  version: 1,
};

/** 归一后的 key。 */
export interface AlertStreamKey {
  readonly alertId?: string;
}

function badArgs(message: string): never {
  throw Object.assign(new Error(message), { code: 'bad-args' });
}

/**
 * 归一 key：空对象 = 全部；alertId 非空字符串；其它形状 bad-args。
 * @param raw - 客户端 key。
 * @returns 归一后的 key。
 */
export function normalizeAlertKey(raw: unknown): AlertStreamKey {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) badArgs('alerts key 必须是对象');
  const value = (raw as Record<string, unknown>)['alertId'];
  if (value === undefined) return {};
  if (typeof value !== 'string' || value.trim() === '') badArgs('alertId 必须是非空字符串');
  return { alertId: value.trim() };
}

/** 订阅身份。 */
export function alertIdentity(key: AlertStreamKey): string {
  return `alerts\u0000${key.alertId ?? '*'}`;
}

/** 构造参数。 */
export interface AlertsPlannerOptions {
  readonly stream: () => InvestAlertStream | undefined;
}

/** 造 `alerts` planner。 */
export function createAlertsPlanner(options: AlertsPlannerOptions): MuxPlanner {
  return async (request) => {
    const key = normalizeAlertKey(request.key);
    const stream = options.stream();
    if (stream === undefined) {
      throw Object.assign(new Error('预警事件流未就绪'), { code: 'not-covered' });
    }
    return {
      identity: alertIdentity(key),
      delivery: 'journal',
      open: async (sink: MuxSink) => {
        const handle = stream.subscribe(key, (event) => {
          sink.push(event);
        });
        return {
          stop: () => { handle.stop(); },
          mode: 'stream' as const,
          delivery: 'journal' as const,
        };
      },
    };
  };
}
