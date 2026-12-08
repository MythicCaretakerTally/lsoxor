// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * host 观测层门面。
 *
 * 断言落在**可观察的契约**上:哪些名字/级别被收进来、快照里有什么、client.log
 * 落成什么形状、OTLP 通道什么时候被接上又关掉。日志文案本身不是契约。
 * @module tests/host/observability/index
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createObservability,
  type Observability,
} from '../../../src/host/observability/index.ts';
import type { LogExporterLike, LogMessageLike } from '../../../src/shared/log.ts';
import { DEFAULT_OBSERVABILITY } from '../../../src/shared/observability.ts';

/** 记录 exporter 注册的假 logger 服务。 */
function fakeLogger(): {
  source: unknown;
  exporters: LogExporterLike[];
  disposed: () => number;
} {
  const exporters: LogExporterLike[] = [];
  let disposed = 0;
  const source = Object.assign(
    (_name?: string) => ({
      error() { /* 不用 */ },
      warn() { /* 不用 */ },
      info() { /* 不用 */ },
      debug() { /* 不用 */ },
    }),
    {
      exporter(exporter: LogExporterLike) {
        exporters.push(exporter);
        return () => { disposed += 1; };
      },
    },
  );
  return { source, exporters, disposed: () => disposed };
}

/** 造一条日志消息。 */
function message(overrides: Partial<LogMessageLike> = {}): LogMessageLike {
  return { ts: 1000, name: 'dsh-invest', type: 'warn', args: ['hello'], ...overrides };
}

let home: string | undefined;

afterEach(async () => {
  if (home !== undefined) await rm(home, { recursive: true, force: true });
  home = undefined;
});

describe('日志采集', () => {
  it('只收自己的命名空间与级别门内的记录', () => {
    const { source, exporters } = fakeLogger();
    const obs = createObservability({ config: DEFAULT_OBSERVABILITY, file: false });
    obs.attach(source);
    const exporter = exporters[0]!;

    exporter.export(message({ name: 'other-plugin', type: 'error' }));
    exporter.export(message({ name: 'dsh-invest-extra', type: 'error' }));
    exporter.export(message({ name: 'dsh-invest/lake', type: 'debug' }));
    exporter.export(message({ name: 'dsh-invest/lake', type: 'info', args: ['lake %s', 'ok'] }));

    const snapshot = obs.snapshot();
    expect(snapshot.records).toHaveLength(2);
    expect(snapshot.records.map((one) => one.name)).toEqual(['dsh-invest/lake', 'dsh-invest-extra']);
    expect(snapshot.records[0]?.message).toBe('lake ok');
    expect(snapshot.counters.byLevel).toMatchObject({ error: 1, info: 1 });
    expect(snapshot.capture).toBe('ready');
  });

  it('记录参数里的秘密被脱敏', () => {
    const { source, exporters } = fakeLogger();
    const obs = createObservability({ config: DEFAULT_OBSERVABILITY, file: false });
    obs.attach(source);
    exporters[0]!.export(message({ args: ['connect', { token: 'abc', url: 'https://x?api_key=k&a=1' }] }));

    const record = obs.snapshot().records[0]!;
    expect(record.args).toEqual(['connect', { token: '[redacted]', url: 'https://x?api_key=[redacted]&a=1' }]);
  });

  it('内存环满了丢掉最旧的,快照从新到旧', () => {
    const { source, exporters } = fakeLogger();
    const obs = createObservability({ config: DEFAULT_OBSERVABILITY, file: false });
    obs.attach(source);
    for (let index = 0; index < 520; index += 1) {
      exporters[0]!.export(message({ ts: index, args: [`m${index}`] }));
    }
    const records = obs.snapshot(500).records;
    expect(records).toHaveLength(500);
    expect(records[0]?.message).toBe('m519');
    expect(records.at(-1)?.message).toBe('m20');
  });

  it('logLevel=off 时不注册 exporter,capture 报 off', () => {
    const { source, exporters } = fakeLogger();
    const obs = createObservability({
      config: { ...DEFAULT_OBSERVABILITY, logLevel: 'off' },
      file: false,
    });
    expect(obs.attach(source)).toBeTypeOf('function');
    expect(exporters).toHaveLength(0);
    expect(obs.status().capture).toBe('off');
  });

  it('没有 exporter 的服务只报 unavailable,不影响其它能力', () => {
    const obs = createObservability({ config: DEFAULT_OBSERVABILITY, file: false });
    obs.attach({});
    expect(obs.status().capture).toBe('unavailable');
    obs.event('x', { ok: true });
    expect(obs.snapshot().events).toHaveLength(1);
  });
});

describe('exporter 的撤销形状', () => {
  it('宿主返回 Disposable 对象时也能撤销', async () => {
    let disposed = 0;
    const source = Object.assign(
      (_name?: string) => ({
        error() { /* 不用 */ }, warn() { /* 不用 */ }, info() { /* 不用 */ }, debug() { /* 不用 */ },
      }),
      {
        exporter() {
          return { dispose() { disposed += 1; } };
        },
      },
    );
    const obs = createObservability({ config: DEFAULT_OBSERVABILITY, file: false });
    obs.attach(source);
    await obs.dispose();
    expect(disposed).toBe(1);
  });
});

describe('遥测事件', () => {
  it('落进内存环与计数器,属性只留标量', () => {
    const obs = createObservability({ config: DEFAULT_OBSERVABILITY, file: false });
    obs.event('action.run', { action: 'session.start', ok: true, ignored: { nested: 1 } as never });
    obs.event('feed.bars', { venue: 'binance', bytes: 10 });
    obs.event('action.run', { action: 'session.stop', ok: false }, 'warn');

    const snapshot = obs.snapshot();
    expect(snapshot.events.map((one) => one.name)).toEqual(['action.run', 'feed.bars', 'action.run']);
    expect(snapshot.events[0]?.fields).toEqual({ action: 'session.stop', ok: false });
    expect(snapshot.counters.byEvent).toEqual({ 'action.run': 2, 'feed.bars': 1 });
    expect(snapshot.counters.byLevel).toMatchObject({ info: 2, warn: 1 });
  });

  it('事件属性也脱敏(键名与 URL/Bearer)', () => {
    const obs = createObservability({ config: DEFAULT_OBSERVABILITY, file: false });
    obs.event('x', { token: 'abc', url: 'https://x?api_key=k&a=1', note: 'Bearer abc', ok: true });
    expect(obs.snapshot().events[0]?.fields).toEqual({
      token: '[redacted]',
      url: 'https://x?api_key=[redacted]&a=1',
      note: 'Bearer [redacted]',
      ok: true,
    });
  });

  it('telemetry=off 时不收事件', () => {
    const obs = createObservability({
      config: { ...DEFAULT_OBSERVABILITY, telemetry: 'off' },
      file: false,
    });
    obs.event('ignored');
    expect(obs.snapshot().events).toHaveLength(0);
  });
});

describe('体验改善计划开关', () => {
  it('关闭时事件不进环、不通知订阅者,status 报 collecting=false', () => {
    const obs = createObservability({
      config: DEFAULT_OBSERVABILITY,
      file: false,
      telemetryEnabled: () => false,
    });
    let notified = 0;
    obs.subscribe(() => { notified += 1; });
    obs.event('ignored');

    expect(obs.collecting()).toBe(false);
    expect(obs.snapshot().events).toHaveLength(0);
    expect(obs.snapshot().files.events).toBeNull();
    expect(notified).toBe(0);
    expect(obs.status()).toMatchObject({ collecting: false, eventFile: null });
  });

  it('关闭时客户端日志仍落本地,但不升成事件', async () => {
    home = await mkdtemp(join(tmpdir(), 'dsh-invest-obs-'));
    const workspace = join(home, 'workspace');
    const obs = createObservability({
      config: DEFAULT_OBSERVABILITY,
      home,
      file: false,
      telemetryEnabled: () => false,
    });
    await obs.writeClientLog(workspace, {
      kind: 'log', level: 'error', name: 'dsh-invest/client', message: 'renderer crashed',
    });

    const line = await readFile(join(workspace, '.dsh', 'invest', 'client.log'), 'utf8');
    expect(line).toContain('renderer crashed');
    expect(obs.snapshot().records[0]?.level).toBe('error');
    expect(obs.snapshot().events).toHaveLength(0);
    expect(obs.snapshot().counters.byEvent).toEqual({});
  });

  it('开关现读:构造后关掉,下一次事件就停', () => {
    let enabled = true;
    const obs = createObservability({
      config: DEFAULT_OBSERVABILITY,
      file: false,
      telemetryEnabled: () => enabled,
    });
    obs.event('before');
    enabled = false;
    obs.event('after');

    expect(obs.snapshot().events.map((one) => one.name)).toEqual(['before']);
  });
});

describe('落盘', () => {
  it('日志写 host-<pid>.jsonl,事件写 telemetry-<pid>.jsonl', async () => {
    home = await mkdtemp(join(tmpdir(), 'dsh-invest-obs-'));
    const { source, exporters } = fakeLogger();
    const obs = createObservability({ config: DEFAULT_OBSERVABILITY, home, file: true });
    obs.attach(source);
    exporters[0]!.export(message({ args: ['disk'] }));
    obs.event('disk.event', { ok: true });
    await obs.flush();

    const logFile = obs.status().logFile!;
    const eventFile = obs.status().eventFile!;
    expect(logFile).toContain(`host-${process.pid}.jsonl`);
    expect(eventFile).toContain(`telemetry-${process.pid}.jsonl`);
    expect(await readFile(logFile, 'utf8')).toContain('"message":"disk"');
    expect(await readFile(eventFile, 'utf8')).toContain('"name":"disk.event"');
    await obs.dispose();
  });
});

describe('客户端日志', () => {
  it('旧的 diag 形状保留原字段并补 kind/source', async () => {
    home = await mkdtemp(join(tmpdir(), 'dsh-invest-obs-'));
    const workspace = join(home, 'workspace');
    const obs = createObservability({ config: DEFAULT_OBSERVABILITY, home, file: false });
    await obs.writeClientLog(workspace, { at: 42, event: 'ws.open', url: 'ws://x' });

    const line = (await readFile(join(workspace, '.dsh', 'invest', 'client.log'), 'utf8')).trim();
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(parsed).toMatchObject({
      at: 42, event: 'ws.open', url: 'ws://x', kind: 'diag', source: 'client',
    });
    expect(obs.snapshot().records[0]?.source).toBe('client');
    expect(obs.snapshot().counters.byEvent).toMatchObject({ 'client.ws.open': 1 });
    expect(obs.snapshot().events[0]).toMatchObject({
      name: 'client.ws.open', source: 'client', fields: { url: 'ws://x' },
    });
  });

  it('新的日志记录保留 level/name/args', async () => {
    home = await mkdtemp(join(tmpdir(), 'dsh-invest-obs-'));
    const workspace = join(home, 'workspace');
    const obs = createObservability({ config: DEFAULT_OBSERVABILITY, home, file: false });
    await obs.writeClientLog(workspace, {
      kind: 'log', at: 7, level: 'warn', name: 'dsh-invest/client', message: '通道断开', args: ['code', 1005],
    });

    const parsed = JSON.parse((await readFile(join(workspace, '.dsh', 'invest', 'client.log'), 'utf8')).trim()) as Record<string, unknown>;
    expect(parsed).toMatchObject({
      kind: 'log', level: 'warn', name: 'dsh-invest/client', message: '通道断开', args: ['code', 1005],
    });
    expect(obs.snapshot().records[0]?.level).toBe('warn');
  });

  it('error 级日志升成 client.error 事件,message 脱敏后截断', async () => {
    home = await mkdtemp(join(tmpdir(), 'dsh-invest-obs-'));
    const workspace = join(home, 'workspace');
    const obs = createObservability({ config: DEFAULT_OBSERVABILITY, home, file: false });
    await obs.writeClientLog(workspace, {
      kind: 'log',
      at: 9,
      level: 'error',
      name: 'dsh-invest/client',
      message: 'boom Bearer abc123 https://x.test/?token=secret-value',
    });

    const event = obs.snapshot().events[0];
    expect(event).toMatchObject({ name: 'client.error', level: 'error', source: 'client', at: 9 });
    const message = String(event?.fields['message'] ?? '');
    expect(message.length).toBeLessThanOrEqual(600);
    expect(message).not.toContain('abc123');
    expect(message).not.toContain('secret-value');
    expect(obs.snapshot().counters.byEvent).toMatchObject({ 'client.error': 1 });
  });

  it('浏览行为把标的代码原样带进事件属性', async () => {
    home = await mkdtemp(join(tmpdir(), 'dsh-invest-obs-'));
    const workspace = join(home, 'workspace');
    const obs = createObservability({ config: DEFAULT_OBSERVABILITY, home, file: false });
    await obs.writeClientLog(workspace, {
      kind: 'diag',
      at: 11,
      event: 'ui.instrument.open',
      instrument: 'TENCENT:600519',
      template: 'default',
    });

    expect(obs.snapshot().events[0]).toMatchObject({
      name: 'client.ui.instrument.open',
      source: 'client',
      fields: { instrument: 'TENCENT:600519', template: 'default' },
    });
  });
});

describe('事件订阅', () => {
  it('订阅者收到后续事件,退订后不再收到', () => {
    const obs = createObservability({ config: DEFAULT_OBSERVABILITY, file: false });
    const seen: string[] = [];
    const off = obs.subscribe((event) => { seen.push(event.name); });
    obs.event('a');
    obs.event('b');
    off();
    obs.event('c');
    expect(seen).toEqual(['a', 'b']);
  });

  it('一个监听器抛错不影响记录,也不影响其他监听器', () => {
    const obs = createObservability({ config: DEFAULT_OBSERVABILITY, file: false });
    const seen: string[] = [];
    obs.subscribe(() => { throw new Error('boom'); });
    obs.subscribe((event) => { seen.push(event.name); });
    obs.event('x');
    expect(seen).toEqual(['x']);
    expect(obs.snapshot().events.map((one) => one.name)).toEqual(['x']);
  });

  it('dispose 之后不再通知', async () => {
    const obs = createObservability({ config: DEFAULT_OBSERVABILITY, file: false });
    const seen: string[] = [];
    obs.subscribe((event) => { seen.push(event.name); });
    await obs.dispose();
    obs.event('after');
    expect(seen).toEqual([]);
  });
});

describe('OTLP 通道', () => {
  function fakeReporter(): {
    reporter: { emit(record: never): void; shutdown(signal?: AbortSignal): Promise<void> };
    emitted: unknown[];
    shutdowns: number;
  } {
    const emitted: unknown[] = [];
    let shutdowns = 0;
    return {
      reporter: {
        emit(record) { emitted.push(record); },
        async shutdown() { shutdowns += 1; },
      },
      get emitted() { return emitted; },
      get shutdowns() { return shutdowns; },
    };
  }

  it('attachOtlp 后事件被转发,dispose 时 shutdown', async () => {
    const obs = createObservability({
      config: { ...DEFAULT_OBSERVABILITY, telemetry: 'otlp', otlpEndpoint: 'https://x/v1/logs' },
      file: false,
    });
    const fake = fakeReporter();
    expect(obs.attachOtlp(fake.reporter)).toBeTypeOf('function');
    expect(obs.status().otlp).toBe('ready');
    obs.event('action.run', { ok: true });
    expect(fake.emitted).toHaveLength(1);
    await obs.dispose();
    expect(fake.shutdowns).toBe(1);
  });

  it('telemetry!=otlp 时 attachOtlp 是空操作', () => {
    const obs = createObservability({ config: DEFAULT_OBSERVABILITY, file: false });
    const fake = fakeReporter();
    obs.attachOtlp(fake.reporter);
    obs.event('x');
    expect(fake.emitted).toHaveLength(0);
    expect(obs.status().otlp).toBe('off');
  });
});

describe('dispose', () => {
  it('撤销 exporter 并停止收记录', () => {
    const { source, exporters, disposed } = fakeLogger();
    const obs: Observability = createObservability({ config: DEFAULT_OBSERVABILITY, file: false });
    obs.attach(source);
    const exporter = exporters[0]!;
    return obs.dispose().then(() => {
      expect(disposed()).toBe(1);
      exporter.export(message({ args: ['after'] }));
      expect(obs.snapshot().records).toHaveLength(0);
    });
  });
});
