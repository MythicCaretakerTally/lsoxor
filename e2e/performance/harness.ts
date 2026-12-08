// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 性能故事共用的采集原语：CDP 指标、网络账本、长任务、宿主 `/health`。
 *
 * 只放测量，不放导航与断言；故事自己决定阶段与判据。
 *
 * @module e2e/performance/harness
 */

import { writeFile } from 'node:fs/promises';
import type { Page, TestInfo } from '@playwright/test';

/** CDP 的最小接口面，避免把 Playwright 的协议类型铺满每个故事。 */
export interface Cdp {
  send(method: string, params?: Record<string, unknown>): Promise<unknown>;
  on(event: string, handler: (payload: Record<string, any>) => void): void;
}

export type Metrics = Record<string, number>;

/** 一次请求的账单条目。 */
export interface RequestRecord {
  readonly url: string;
  readonly phase: string;
  bytes: number;
}

/** 阶段间有意义的性能计数。 */
export interface MetricDelta {
  readonly taskMs: number;
  readonly scriptMs: number;
  readonly layoutMs: number;
  readonly recalcStyleMs: number;
  readonly layoutCount: number;
  readonly recalcStyleCount: number;
  readonly heapDeltaMb: number;
  readonly nodesDelta: number;
  readonly listenersDelta: number;
}

export interface LongTaskSample {
  readonly start: number;
  readonly duration: number;
}

/** 页面内装长任务观察器；必须在导航前调用。 */
export async function installLongTasks(page: Page, key = '__dshInvestPerfLongTasks'): Promise<void> {
  await page.addInitScript((targetKey: string) => {
    const holder = globalThis as unknown as Record<string, LongTaskSample[]>;
    holder[targetKey] = [];
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        (holder[targetKey] as LongTaskSample[]).push({ start: entry.startTime, duration: entry.duration });
      }
    });
    observer.observe({ type: 'longtask', buffered: true });
  }, key);
}

/** 页面内记下的长任务。 */
export async function readLongTasks(page: Page, key = '__dshInvestPerfLongTasks'): Promise<LongTaskSample[]> {
  return page.evaluate((targetKey: string) => (
    globalThis as unknown as Record<string, LongTaskSample[]>
  )[targetKey] ?? [], key);
}

/** 阶段内的长任务统计（按开始时间归属）。 */
export function longTaskStats(
  tasks: readonly LongTaskSample[],
  from: number,
  to: number,
): { count: number; totalMs: number; longestMs: number } {
  const inside = tasks.filter((task) => task.start >= from && task.start < to);
  return {
    count: inside.length,
    totalMs: Math.round(inside.reduce((sum, task) => sum + task.duration, 0)),
    longestMs: Math.round(inside.reduce((max, task) => Math.max(max, task.duration), 0)),
  };
}

/** 开一条 CDP 会话并打开采样域。 */
export async function openCdp(page: Page, sampleIntervalUs = 500): Promise<Cdp> {
  const cdp = await page.context().newCDPSession(page) as unknown as Cdp;
  await cdp.send('Performance.enable');
  await cdp.send('Page.enable');
  await cdp.send('Network.enable');
  await cdp.send('HeapProfiler.enable');
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: sampleIntervalUs });
  return cdp;
}

/** 取一次性能计数（不强制 GC）。 */
export async function metrics(cdp: Cdp): Promise<Metrics> {
  const result = await cdp.send('Performance.getMetrics') as {
    metrics: { name: string; value: number }[];
  };
  return Object.fromEntries(result.metrics.map((entry) => [entry.name, entry.value]));
}

/** 取一次 GC 之后的性能计数。 */
export async function snapshot(cdp: Cdp): Promise<Metrics> {
  await cdp.send('HeapProfiler.collectGarbage');
  return metrics(cdp);
}

/** 只保留阶段间有意义的计数，单位换算成毫秒 / MB。 */
export function metricDelta(before: Metrics, after: Metrics): MetricDelta {
  const duration = (name: string): number => Math.round(((after[name] ?? 0) - (before[name] ?? 0)) * 1000);
  return {
    taskMs: duration('TaskDuration'),
    scriptMs: duration('ScriptDuration'),
    layoutMs: duration('LayoutDuration'),
    recalcStyleMs: duration('RecalcStyleDuration'),
    layoutCount: Math.round((after.LayoutCount ?? 0) - (before.LayoutCount ?? 0)),
    recalcStyleCount: Math.round((after.RecalcStyleCount ?? 0) - (before.RecalcStyleCount ?? 0)),
    heapDeltaMb: Number((((after.JSHeapUsedSize ?? 0) - (before.JSHeapUsedSize ?? 0)) / 1048576).toFixed(2)),
    nodesDelta: Math.round((after.Nodes ?? 0) - (before.Nodes ?? 0)),
    listenersDelta: Math.round((after.JSEventListeners ?? 0) - (before.JSEventListeners ?? 0)),
  };
}

/** 本次运行的网络流水；按 `lastActivityAt` 判断「静下来」。 */
export class NetworkLedger {
  readonly records: RequestRecord[] = [];
  lastActivityAt = Date.now();
  private readonly inflight = new Map<string, RequestRecord>();
  private currentPhase = 'preboot';
  private readonly quietMs: number;
  private readonly quietCapMs: number;

  constructor(cdp: Cdp, options: { readonly quietMs?: number; readonly quietCapMs?: number } = {}) {
    this.quietMs = options.quietMs ?? 800;
    this.quietCapMs = options.quietCapMs ?? 8_000;
    cdp.on('Network.requestWillBeSent', (event) => {
      const record: RequestRecord = {
        url: String(event.request?.url ?? ''),
        phase: this.currentPhase,
        bytes: 0,
      };
      this.records.push(record);
      this.inflight.set(String(event.requestId), record);
      this.lastActivityAt = Date.now();
    });
    cdp.on('Network.loadingFinished', (event) => {
      const record = this.inflight.get(String(event.requestId));
      if (record === undefined) return;
      record.bytes = Number(event.encodedDataLength ?? 0);
      this.inflight.delete(String(event.requestId));
      this.lastActivityAt = Date.now();
    });
    cdp.on('Network.loadingFailed', (event) => {
      this.inflight.delete(String(event.requestId));
      this.lastActivityAt = Date.now();
    });
  }

  phase(name: string): void {
    this.currentPhase = name;
  }

  slice(phase: string, since = 0): RequestRecord[] {
    return this.records.slice(since).filter((record) => record.phase === phase);
  }

  /** 等「quietMs 内没有新请求」，最多 quietCapMs。 */
  async settle(): Promise<void> {
    const deadline = Date.now() + this.quietCapMs;
    for (;;) {
      await new Promise((resolve) => { setTimeout(resolve, 100); });
      if (Date.now() - this.lastActivityAt >= this.quietMs) return;
      if (Date.now() >= deadline) return;
    }
  }
}

/** 按首段路径把请求归堆，给人看的账单只列大头。 */
export function topRequests(
  records: readonly RequestRecord[],
  limit = 10,
): { url: string; bytes: number; count: number }[] {
  const grouped = new Map<string, { bytes: number; count: number }>();
  for (const record of records) {
    let key: string;
    try {
      const parsed = new URL(record.url);
      key = `${parsed.origin}${parsed.pathname}`;
    } catch {
      key = record.url;
    }
    const entry = grouped.get(key) ?? { bytes: 0, count: 0 };
    entry.bytes += record.bytes;
    entry.count += 1;
    grouped.set(key, entry);
  }
  return [...grouped.entries()]
    .sort((left, right) => right[1].bytes - left[1].bytes)
    .slice(0, limit)
    .map(([url, entry]) => ({ url, bytes: entry.bytes, count: entry.count }));
}

/** `/health` 里本套件关心的段。 */
export interface MuxHealth {
  readonly sockets: number;
  readonly logical: number;
  readonly shared: number;
  readonly refs: number;
  readonly dropped: number;
  readonly framesOut: number;
  readonly pushedByKind?: Readonly<Record<string, number>>;
  readonly kinds: number;
  readonly kindIds: readonly string[];
  readonly datasets: number;
}

export interface DatasetHealth {
  readonly providers: number;
  readonly control?: number;
  readonly topics: number;
  readonly sinks: number;
  readonly upstreams: number;
  readonly retained?: number;
  readonly pollers: number;
  readonly coalesced: number;
  readonly dropped: number;
  readonly cacheHits?: number;
  readonly cacheMisses?: number;
  readonly floorHolds?: number;
}

export interface PerfHealth {
  readonly mux?: MuxHealth;
  readonly datasets?: DatasetHealth;
  readonly traffic?: Record<string, unknown>;
  readonly pacing?: Record<string, unknown>;
}

/** 从页面读宿主 `/health`（同源 fetch 自带 token）。 */
export async function readHealth(page: Page): Promise<PerfHealth> {
  return page.evaluate(async () => {
    const response = await fetch('/dsh-invest/health');
    return response.json();
  }) as Promise<PerfHealth>;
}

/** 写 JSON 账单、打印汇总、截图并 attach 到报告。 */
export async function writeBudget(
  testInfo: TestInfo,
  name: string,
  report: unknown,
  lines: readonly string[],
  page?: Page,
  screenshot?: string,
): Promise<void> {
  console.log(['', ...lines, ''].join('\n'));
  await writeFile(testInfo.outputPath(`${name}.json`), JSON.stringify(report, null, 2), 'utf8');
  if (page === undefined || screenshot === undefined) return;
  const png = await page.screenshot({ fullPage: false });
  await writeFile(testInfo.outputPath(screenshot), png);
  await testInfo.attach(screenshot.replace(/\.png$/u, ''), { body: png, contentType: 'image/png' });
}
