// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 价格预警目录的可观察 store。
 *
 * 数据只有两个入口：首次打开的一次性 HTTP 读，以及 mux `alerts` 订阅推送的
 * 视图/状态/命中。这里没有定时器 —— 实时性由宿主推送负责，浏览器不轮询。
 *
 * @module dsh-invest-schedule/client/price-alert-store
 */

import type { InvestAlertsApi } from 'dsh-invest/client/service';
import type { InvestAlertEvent } from 'dsh-invest';
import type { PriceAlertStatusView, PriceAlertView, PriceHit } from '../shared/price-alert.ts';
import { createPriceAlertApi, type PriceAlertApi } from './price-alert-api.ts';

/** 快照。 */
export interface PriceAlertSnapshot {
  readonly status: 'loading' | 'ready' | 'error';
  readonly alerts: readonly PriceAlertView[];
  readonly error?: string;
  /** 每次变更自增；订阅方可据此判断快照是否变化。 */
  readonly revision: number;
}

const INITIAL: PriceAlertSnapshot = { status: 'loading', alerts: [], revision: 0 };

/** mux 端口可能比 invest 服务晚到；订阅前的重试间隔。 */
const PORT_RETRY_MS = 500;

function objectOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function viewOf(value: unknown): PriceAlertView | undefined {
  const view = objectOf(value);
  const record = objectOf(view?.['record']);
  const status = objectOf(view?.['status']);
  if (record === undefined || status === undefined) return undefined;
  if (typeof record['id'] !== 'string' || typeof record['title'] !== 'string') return undefined;
  if (status['alertId'] !== record['id'] || typeof status['state'] !== 'string') return undefined;
  return view as unknown as PriceAlertView;
}

function statusOf(value: unknown): PriceAlertStatusView | undefined {
  const status = objectOf(value);
  if (status === undefined || typeof status['alertId'] !== 'string' || typeof status['state'] !== 'string') return undefined;
  return status as unknown as PriceAlertStatusView;
}

function hitOf(value: unknown): PriceHit | undefined {
  const hit = objectOf(value);
  if (hit === undefined || typeof hit['id'] !== 'string' || typeof hit['alertId'] !== 'string') return undefined;
  return hit as unknown as PriceHit;
}

/** 价格预警目录。 */
export class PriceAlertStore {
  private snapshot: PriceAlertSnapshot = INITIAL;
  private readonly listeners = new Set<() => void>();
  private inFlight = false;
  private pending = false;
  private disposed = false;
  private stopAlerts: (() => void) | undefined;

  constructor(private readonly api: PriceAlertApi = createPriceAlertApi()) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  getSnapshot = (): PriceAlertSnapshot => this.snapshot;

  /** 首次读取；之后只靠推送更新。 */
  start(): void {
    if (this.disposed) return;
    void this.refresh();
  }

  /**
   * 接上 mux `alerts` 推送：事件带完整视图/状态/命中，直接合并进快照。
   * 端口晚到时短暂重试；始终没有端口就只有首读那一份。
   * @param alerts - `ctx.invest.alerts`。
   * @returns 断开器。
   */
  connect(alerts: InvestAlertsApi | undefined): () => void {
    this.stopAlerts?.();
    this.stopAlerts = undefined;
    if (alerts === undefined) return () => {};

    let stopped = false;
    let handle: (() => void) | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;

    const attach = (): void => {
      if (stopped || this.disposed) return;
      const stop = alerts.subscribe({}, {
        onAlert: (event) => { this.applyEvent(event); },
      });
      if (stop !== undefined) {
        handle = stop;
        return;
      }
      retry = setTimeout(attach, PORT_RETRY_MS);
      (retry as { unref?: () => void }).unref?.();
    };
    attach();

    const disconnect = (): void => {
      if (stopped) return;
      stopped = true;
      if (retry !== undefined) clearTimeout(retry);
      retry = undefined;
      handle?.();
      handle = undefined;
      if (this.stopAlerts === disconnect) this.stopAlerts = undefined;
    };
    this.stopAlerts = disconnect;
    return disconnect;
  }

  /** 重读；写操作与老宿主的兜底路径用它。并发调用合并。 */
  refresh(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (this.inFlight) {
      this.pending = true;
      return Promise.resolve();
    }
    this.inFlight = true;
    const run = async (): Promise<void> => {
      do {
        this.pending = false;
        const result = await this.api.list('all');
        if (this.disposed) return;
        if (result.ok) {
          this.publish({
            status: 'ready',
            alerts: result.value.alerts,
            revision: this.snapshot.revision + 1,
          });
        } else {
          this.publish({
            ...this.snapshot,
            status: 'error',
            error: result.message,
            revision: this.snapshot.revision + 1,
          });
        }
      } while (this.pending && !this.disposed);
    };
    return run().finally(() => { this.inFlight = false; });
  }

  dispose(): void {
    this.disposed = true;
    this.stopAlerts?.();
    this.stopAlerts = undefined;
    this.listeners.clear();
  }

  /** 把一条推送合并进目录；载荷不认识时退回一次重读（老宿主）。 */
  private applyEvent(event: InvestAlertEvent): void {
    if (this.disposed) return;
    const payload = objectOf(event.payload);
    if (event.type === 'hit') {
      const hit = hitOf(payload?.['hit']);
      if (hit === undefined) return;
      this.patch(event.alertId, (view) => ({ ...view, lastEvent: hit }));
      return;
    }
    if (event.type === 'status') {
      const status = statusOf(payload);
      if (status === undefined) return;
      this.patch(event.alertId, (view) => ({ ...view, status }));
      return;
    }
    if (payload?.['deleted'] === true) {
      this.remove(event.alertId);
      return;
    }
    const view = viewOf(payload?.['view']);
    if (view === undefined) {
      void this.refresh();
      return;
    }
    this.upsert(view);
  }

  private patch(id: string, merge: (view: PriceAlertView) => PriceAlertView): void {
    if (!this.snapshot.alerts.some((view) => view.record.id === id)) {
      void this.refresh();
      return;
    }
    const alerts = this.snapshot.alerts.map((view) => (view.record.id === id ? merge(view) : view));
    this.publish({ ...this.snapshot, status: 'ready', error: undefined, alerts, revision: this.snapshot.revision + 1 });
  }

  private upsert(view: PriceAlertView): void {
    const at = this.snapshot.alerts.findIndex((one) => one.record.id === view.record.id);
    const alerts = at < 0
      ? [...this.snapshot.alerts, view]
      : this.snapshot.alerts.map((one, index) => (index === at ? view : one));
    this.publish({ ...this.snapshot, status: 'ready', error: undefined, alerts, revision: this.snapshot.revision + 1 });
  }

  private remove(id: string): void {
    const alerts = this.snapshot.alerts.filter((view) => view.record.id !== id);
    this.publish({ ...this.snapshot, status: 'ready', error: undefined, alerts, revision: this.snapshot.revision + 1 });
  }

  private publish(next: PriceAlertSnapshot): void {
    this.snapshot = next;
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        /* 订阅者抛错不影响目录 */
      }
    }
  }
}
