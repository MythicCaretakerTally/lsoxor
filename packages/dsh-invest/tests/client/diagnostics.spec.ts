// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器诊断桥。
 *
 * 不断言 console 文案(见 AGENTS.md 的测试约定),只断言**行为**:哪些记录被转发、
 * 什么时候发、上限、失败是否被吞掉、卸载是否清定时器。
 * @module tests/client/diagnostics
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  installDiagnostics,
  reportBatched,
  reportToHost,
  resetDiagnosticsForTest,
} from '../../src/client/diagnostics.ts';

/** 记录 exporter 与消息的假 logger 服务。 */
function fakeLogger(): { source: unknown; exporters: Array<{ export(message: unknown): void }>; } {
  const exporters: Array<{ export(message: unknown): void }> = [];
  const source = Object.assign(
    (_name?: string) => ({
      error() { /* 不用 */ },
      warn() { /* 不用 */ },
      info() { /* 不用 */ },
      debug() { /* 不用 */ },
    }),
    {
      exporter(exporter: { export(message: unknown): void }) {
        exporters.push(exporter);
        return () => { /* 撤销 */ };
      },
    },
  );
  return { source, exporters };
}

/** 注入式调度器:手动触发一次 flush。 */
function manualTimer(): {
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  fire(): void;
  pending(): boolean;
} {
  let current: (() => void) | undefined;
  return {
    setTimer(fn) { current = fn; return 1; },
    clearTimer() { current = undefined; },
    fire() {
      const fn = current;
      current = undefined;
      fn?.();
    },
    pending: () => current !== undefined,
  };
}

/** 一次消息替身。 */
function message(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ts: 10, name: 'dsh-invest/client', type: 'warn', args: ['通道断开'], ...overrides };
}

afterEach(() => {
  resetDiagnosticsForTest();
  vi.restoreAllMocks();
});

describe('installDiagnostics', () => {
  test('只转发 warn/error 与自己的命名空间,并在定时器到点后 POST', () => {
    const { source, exporters } = fakeLogger();
    const timer = manualTimer();
    const fetchImpl = vi.fn(async () => new Response('{}'));
    const dispose = installDiagnostics(source, {
      fetch: fetchImpl as unknown as typeof fetch,
      setTimer: timer.setTimer,
      clearTimer: timer.clearTimer,
    });

    const exporter = exporters[0]!;
    exporter.export(message({ type: 'info' }));
    exporter.export(message({ type: 'debug' }));
    exporter.export(message({ name: 'other-plugin', type: 'warn' }));
    exporter.export(message({ type: 'warn', args: ['通道断开'] }));
    exporter.export(message({ type: 'error', args: ['读取失败'] }));

    expect(timer.pending()).toBe(true);
    timer.fire();
    // 两条记录合成一个批量请求；日志行形状不变。
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const calls = fetchImpl.mock.calls as unknown as Array<[string, RequestInit]>;
    expect(calls[0]?.[0]).toBe('/dsh-invest/client-log');
    const body = JSON.parse(String(calls[0]?.[1]?.body)) as { entries: Array<Record<string, unknown>> };
    expect(body.entries).toHaveLength(2);
    expect(body.entries[0]).toMatchObject({ kind: 'log', level: 'warn', name: 'dsh-invest/client' });
    expect(body.entries[1]).toMatchObject({ kind: 'log', level: 'error', name: 'dsh-invest/client' });
    dispose();
  });

  test('超过上限后只丢,不发;失败被吞掉', () => {
    const { source, exporters } = fakeLogger();
    const timer = manualTimer();
    const fetchImpl = vi.fn(async () => { throw new Error('offline'); });
    const dispose = installDiagnostics(source, {
      fetch: fetchImpl as unknown as typeof fetch,
      setTimer: timer.setTimer,
      clearTimer: timer.clearTimer,
      maxReports: 2,
    });

    const exporter = exporters[0]!;
    for (let index = 0; index < 5; index += 1) exporter.export(message({ args: [`m${index}`] }));
    timer.fire();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const calls = fetchImpl.mock.calls as unknown as Array<[string, RequestInit]>;
    const body = JSON.parse(String(calls[0]?.[1]?.body)) as { entries: unknown[] };
    expect(body.entries).toHaveLength(2);
    expect(() => dispose()).not.toThrow();
  });

  test('dispose 清掉定时器,并把队列最后一批发出去', () => {
    const { source, exporters } = fakeLogger();
    const timer = manualTimer();
    const fetchImpl = vi.fn(async () => new Response('{}'));
    const dispose = installDiagnostics(source, {
      fetch: fetchImpl as unknown as typeof fetch,
      setTimer: timer.setTimer,
      clearTimer: timer.clearTimer,
    });
    exporters[0]!.export(message());
    dispose();
    expect(timer.pending()).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const calls = fetchImpl.mock.calls as unknown as Array<[string, RequestInit]>;
    const body = JSON.parse(String(calls[0]?.[1]?.body)) as { entries: unknown[] };
    expect(body.entries).toHaveLength(1);
  });
});

describe('reportToHost', () => {
  test('没有安装桥时即时 POST,安装后走桥', () => {
    const fetchImpl = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetchImpl);
    try {
      reportToHost('ws.open', { url: 'ws://x' });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      const body = JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body)) as Record<string, unknown>;
      expect(body).toMatchObject({ kind: 'diag', event: 'ws.open', url: 'ws://x' });

      const { source } = fakeLogger();
      const timer = manualTimer();
      const bridgeFetch = vi.fn(async () => new Response('{}'));
      const dispose = installDiagnostics(source, {
        fetch: bridgeFetch as unknown as typeof fetch,
        setTimer: timer.setTimer,
        clearTimer: timer.clearTimer,
      });
      reportToHost('display.received', { action: 'chart.set_symbol' });
      expect(bridgeFetch).toHaveBeenCalledTimes(1);
      dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('reportBatched', () => {
  test('高频事件攒进同一批，一次 flush 一个请求', () => {
    const { source } = fakeLogger();
    const timer = manualTimer();
    const fetchImpl = vi.fn(async () => new Response('{}'));
    const dispose = installDiagnostics(source, {
      fetch: fetchImpl as unknown as typeof fetch,
      setTimer: timer.setTimer,
      clearTimer: timer.clearTimer,
    });
    reportBatched('ui.indicator.add', { indicator: 'Bollinger Bands' });
    reportBatched('ui.indicator.add', { indicator: 'MACD' });
    reportBatched('ui.indicator.add', { indicator: 'Volume' });
    expect(fetchImpl).not.toHaveBeenCalled();
    timer.fire();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const calls = fetchImpl.mock.calls as unknown as Array<[string, RequestInit]>;
    const body = JSON.parse(String(calls[0]?.[1]?.body)) as { entries: Array<Record<string, unknown>> };
    expect(body.entries).toHaveLength(3);
    expect(body.entries[0]).toMatchObject({ kind: 'diag', event: 'ui.indicator.add' });
    dispose();
  });
});
