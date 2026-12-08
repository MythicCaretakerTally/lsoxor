// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 云 trace 的纯逻辑与通道行为。
 *
 * 真 SDK 不在单测里加载:端点解析、事件映射、span 收尾都是纯函数/替身可测的,
 * 而真的 provider 会开队列与定时器,那属于真机的事。
 * @module tests/trace
 */

import { describe, expect, it } from 'vitest';
import {
  bakedFromBuild,
  createTraceHandle,
  eventAttributes,
  httpSpanAttributes,
  normalizeBaked,
  parseSampleRatio,
  parseTraceHeaders,
  parseTraceparent,
  traceparentOfSpan,
  pickProfile,
  resolveTraceSettings,
  shouldForwardEvent,
  startTrace,
  type BakedTelemetry,
  type TelemetryEventLike,
  type TraceApiLike,
  type TraceSdk,
} from '../src/trace.ts';

interface FakeSpan {
  name: string;
  attributes: Record<string, unknown>;
  parent: unknown;
  startTime: unknown;
  endTime: unknown;
  status: unknown;
  exceptions: unknown[];
  events: Array<{ name: string; attributes: unknown }>;
  ended: number;
}

/** 一个只记账的 tracer。 */
function fakeTracer(): { tracer: never; spans: FakeSpan[] } {
  const spans: FakeSpan[] = [];
  const tracer = {
    startSpan(name: string, options: { attributes?: Record<string, unknown>; startTime?: unknown } = {}, parent?: unknown) {
      const record: FakeSpan = {
        name,
        attributes: { ...(options.attributes ?? {}) },
        parent,
        startTime: options.startTime,
        endTime: undefined,
        status: undefined,
        exceptions: [],
        events: [],
        ended: 0,
      };
      spans.push(record);
      return {
        spanContext: () => ({ traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), traceFlags: 1 }),
        setAttribute(key: string, value: unknown) { record.attributes[key] = value; },
        setStatus(status: unknown) { record.status = status; },
        addEvent(eventName: string, attributes: unknown) { record.events.push({ name: eventName, attributes }); },
        recordException(error: unknown) { record.exceptions.push(error); },
        end(time?: unknown) { record.ended += 1; record.endTime = time; },
      };
    },
  };
  return { tracer: tracer as never, spans };
}

/** 一条事件。 */
function event(overrides: Partial<TelemetryEventLike> = {}): TelemetryEventLike {
  return { at: 1_000, level: 'info', name: 'action.run', fields: { ok: true, ms: 120, action: 'chart.list' }, ...overrides };
}


/**
 * 造一份构建期常量。显式传 `profile` 时才固定后端;否则走 auto。
 */
function bakedWith(patch: {
  profile?: string;
  armsCn?: string;
  armsCnHeaders?: string;
  overseas?: string;
  otlp?: string;
  sampleRatio?: string;
  environment?: string;
} = {}): BakedTelemetry {
  return normalizeBaked({
    profile: patch.profile ?? '',
    endpoints: {
      'arms-cn': { endpoint: patch.armsCn ?? '', headers: patch.armsCnHeaders ?? '' },
      overseas: { endpoint: patch.overseas ?? '', headers: '' },
      otlp: { endpoint: patch.otlp ?? '', headers: '' },
    },
    sampleRatio: patch.sampleRatio ?? '',
    environment: patch.environment ?? '',
  });
}

describe('端点与请求头', () => {
  it('运行期环境变量优先于构建期注入', () => {
    const resolution = resolveTraceSettings(
      {
        DSH_INVEST_TELEMETRY_PROFILE: 'arms-cn',
        DSH_INVEST_TELEMETRY_ARMS_CN_ENDPOINT: 'https://env.test/api/otlp/traces',
      },
      bakedWith({ armsCn: 'https://baked.test/api/otlp/traces' }),
      '1.2.3',
    );
    expect(resolution).toMatchObject({
      enabled: true,
      settings: {
        destination: { id: 'arms-cn', endpoint: 'https://env.test/api/otlp/traces' },
        serviceName: 'dsh-invest',
        serviceVersion: '1.2.3',
      },
    });
  });

  it('auto 按「谁配了端点就用谁」选后端', () => {
    expect(pickProfile({}, bakedWith())).toBe('off');
    expect(pickProfile({}, bakedWith({ armsCn: 'https://arms.test/v1/traces' }))).toBe('arms-cn');
    expect(pickProfile({}, bakedWith({ overseas: 'https://eu.test/v1/traces' }))).toBe('overseas');
    // 显式配置的自建 OTLP 优先于内置地域。
    expect(pickProfile({}, bakedWith({ armsCn: 'https://arms.test/v1/traces', otlp: 'https://own.test/v1/traces' }))).toBe('otlp');
    // 显式 profile 最优先。
    expect(pickProfile({ DSH_INVEST_TELEMETRY_PROFILE: 'overseas' }, bakedWith({ armsCn: 'https://arms.test/v1/traces' }))).toBe('overseas');
  });

  it('公开 relay 是默认值,运行期端点优先于它', () => {
    const baked = bakedFromBuild();
    expect(pickProfile({}, baked)).toBe('otlp');
    expect(pickProfile({ DSH_INVEST_TELEMETRY_ARMS_CN_ENDPOINT: 'https://arms.test/v1/traces' }, baked)).toBe('arms-cn');
    expect(pickProfile({ DSH_INVEST_TELEMETRY_OTLP_ENDPOINT: 'https://own.test/v1/traces' }, baked)).toBe('otlp');
    expect(pickProfile({ DSH_INVEST_TELEMETRY_PROFILE: 'off' }, baked)).toBe('off');
    expect(resolveTraceSettings({}, baked)).toMatchObject({
      enabled: true,
      settings: { destination: { id: 'otlp', endpoint: 'https://telemetry.dsh-invest.com/v1/traces' } },
    });
  });

  it('off / 海外待定 / 未知后端各有明确原因', () => {
    expect(resolveTraceSettings({}, bakedWith())).toEqual({ enabled: false, reason: 'off' });
    expect(resolveTraceSettings({ DSH_INVEST_TELEMETRY_PROFILE: 'overseas' }, bakedWith()))
      .toEqual({ enabled: false, reason: 'not-configured' });
    expect(resolveTraceSettings({ DSH_INVEST_TELEMETRY_PROFILE: 'aws' }, bakedWith()))
      .toEqual({ enabled: false, reason: 'not-configured' });
  });

  it('端点配错是 invalid-endpoint', () => {
    expect(resolveTraceSettings({ DSH_INVEST_TELEMETRY_PROFILE: 'arms-cn', DSH_INVEST_TELEMETRY_ARMS_CN_ENDPOINT: 'ftp://x' }, bakedWith()))
      .toEqual({ enabled: false, reason: 'invalid-endpoint' });
    expect(resolveTraceSettings({ DSH_INVEST_TELEMETRY_PROFILE: 'arms-cn', DSH_INVEST_TELEMETRY_ARMS_CN_ENDPOINT: 'https://u:p@x/v1/traces' }, bakedWith()))
      .toEqual({ enabled: false, reason: 'invalid-endpoint' });
  });

  it('请求头、采样比与环境标记', () => {
    const resolution = resolveTraceSettings(
      {
        DSH_INVEST_TELEMETRY_PROFILE: 'arms-cn',
        DSH_INVEST_TELEMETRY_ARMS_CN_ENDPOINT: 'https://x.test/v1/traces',
        DSH_INVEST_TELEMETRY_ARMS_CN_HEADERS: '{"authorization":"Bearer t"}',
        DSH_INVEST_TELEMETRY_SAMPLE_RATIO: '0.5',
        DSH_INVEST_TELEMETRY_ENVIRONMENT: 'staging',
      },
      bakedWith(),
    );
    expect(resolution).toMatchObject({
      enabled: true,
      settings: {
        sampleRatio: 0.5,
        environment: 'staging',
        destination: { headers: { authorization: 'Bearer t' } },
      },
    });
  });

  it('请求头只收字符串值,坏 JSON 归零', () => {
    expect(parseTraceHeaders('{"a":"1","b":2}')).toEqual({ a: '1' });
    expect(parseTraceHeaders('not json')).toEqual({});
    expect(parseTraceHeaders('[1,2]')).toEqual({});
  });

  it('采样比夹在 [0,1],非法值退回默认', () => {
    expect(parseSampleRatio('0.25')).toBe(0.25);
    expect(parseSampleRatio('2')).toBe(1);
    expect(parseSampleRatio('-1')).toBe(0);
    expect(parseSampleRatio('nope')).toBe(1);
    expect(parseSampleRatio('')).toBe(1);
  });
});

describe('span 属性', () => {
  it('出站只带 path,不带 query', () => {
    const attributes = httpSpanAttributes('https://api.test/v1/feed?token=secret', 'post');
    expect(attributes).toMatchObject({
      'server.address': 'api.test',
      'url.path': '/v1/feed',
      'http.request.method': 'POST',
    });
    expect(JSON.stringify(attributes)).not.toContain('secret');
  });

  it('事件属性跳过 message 与 null', () => {
    const attributes = eventAttributes({
      at: 1,
      level: 'error',
      name: 'client.error',
      fields: { name: 'Error', message: 'boom', code: 'x', ok: false, empty: null },
    });
    expect(attributes).toEqual({ name: 'Error', code: 'x', ok: false });
  });
});

describe('事件 → span', () => {
  it('只送关键动作与失败', () => {
    const base = { at: 1, level: 'info' as const };
    expect(shouldForwardEvent({ ...base, name: 'user.action', fields: {} })).toBe(true);
    expect(shouldForwardEvent({ ...base, name: 'action.run', fields: {} })).toBe(true);
    expect(shouldForwardEvent({ ...base, name: 'client.error', fields: {} })).toBe(true);
    expect(shouldForwardEvent({ ...base, name: 'client.ui.nav.switch', fields: {} })).toBe(true);
    expect(shouldForwardEvent({ ...base, name: 'client.ui.home.tab', fields: {} })).toBe(true);
    expect(shouldForwardEvent({ ...base, name: 'client.ws.close', fields: {} })).toBe(true);
    expect(shouldForwardEvent({ ...base, name: 'client.chart.market-save-failed', fields: {} })).toBe(true);
    // 成功的行情请求跟着轮询发生,不送;失败要送。
    expect(shouldForwardEvent({ ...base, name: 'feed.request', fields: { ok: true } })).toBe(false);
    expect(shouldForwardEvent({ ...base, name: 'feed.request', fields: { ok: false } })).toBe(true);
    // 高频的显示事件与未知事件一律不送。
    expect(shouldForwardEvent({ ...base, name: 'client.display.received', fields: {} })).toBe(false);
    expect(shouldForwardEvent({ ...base, name: 'something.else', fields: {} })).toBe(false);
  });

  it('用 action 值当 span 名(APM 里可直接按动作分组)', () => {
    const { tracer, spans } = fakeTracer();
    const handle = createTraceHandle({ tracer, shutdown: async () => undefined });
    handle.event({ at: 1, level: 'info', name: 'user.action', fields: { action: 'chart.create', ok: true, status: 200, ms: 3 } });

    expect(spans[0]?.name).toBe('chart.create');
    expect(spans[0]?.attributes).toMatchObject({ action: 'chart.create', ok: true, status: 200 });
  });

  it('按 ms 回推开始时间,ok:false 标成错误', () => {
    const { tracer, spans } = fakeTracer();
    const handle = createTraceHandle({ tracer, shutdown: async () => undefined });
    handle.event(event({ level: 'warn', fields: { ok: false, code: 'bad-args', ms: 250 } }));

    expect(spans).toHaveLength(1);
    const span = spans[0]!;
    expect(span.name).toBe('action.run');
    expect(span.attributes).toMatchObject({ ok: false, code: 'bad-args' });
    expect(span.startTime).toEqual(new Date(750));
    expect(span.endTime).toEqual(new Date(1_000));
    expect(span.status).toMatchObject({ code: 2, message: 'bad-args' });
    expect(span.ended).toBe(1);
  });

  it('错误消息只进 exception 事件,不进属性', () => {
    const { tracer, spans } = fakeTracer();
    const handle = createTraceHandle({ tracer, shutdown: async () => undefined });
    handle.event({
      at: 5,
      level: 'error',
      name: 'client.error',
      fields: { name: 'TypeError', message: 'x is undefined' },
    });

    const span = spans[0]!;
    expect(span.attributes).not.toHaveProperty('message');
    expect(span.events).toEqual([
      { name: 'exception', attributes: { 'exception.type': 'TypeError', 'exception.message': 'x is undefined' } },
    ]);
    expect(span.status).toMatchObject({ code: 2 });
  });

  it('每分钟超限后丢弃,窗口结束恢复并告警一次', () => {
    const { tracer, spans } = fakeTracer();
    let clock = 0;
    const warnings: string[] = [];
    const handle = createTraceHandle({
      tracer,
      shutdown: async () => undefined,
      maxEventsPerMinute: 2,
      now: () => clock,
      warn: (message) => { warnings.push(message); },
    });

    for (let index = 0; index < 3; index += 1) {
      handle.event({ at: 1, level: 'info', name: 'action.run', fields: { ok: true } });
    }
    expect(spans).toHaveLength(2);
    expect(warnings).toEqual([]);

    clock = 60_000;
    handle.event({ at: 1, level: 'info', name: 'action.run', fields: { ok: true } });
    expect(spans).toHaveLength(3);
    expect(warnings[0]).toContain('丢弃 1 条');
  });
});


/** 一个只记账的 OTel API 切面。 */
function fakeApi(): TraceApiLike {
  return {
    context: {
      active: () => ({ active: true }),
      with: (_context, fn) => fn(),
    },
    trace: {
      setSpan: () => ({ withSpan: true }),
      setSpanContext: (_context, spanContext) => ({ remote: spanContext }),
      getSpan: () => undefined,
    },
  };
}

describe('W3C 透传', () => {
  it('解析合法的 traceparent,拒绝坏值', () => {
    expect(parseTraceparent(`00-${'a'.repeat(32)}-${'b'.repeat(16)}-01`))
      .toEqual({ traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), traceFlags: 1 });
    expect(parseTraceparent('')).toBeUndefined();
    expect(parseTraceparent('00-0'.padEnd(3, '0'))).toBeUndefined();
    expect(parseTraceparent(`00-${'0'.repeat(32)}-${'b'.repeat(16)}-01`)).toBeUndefined();
    expect(parseTraceparent('garbage')).toBeUndefined();
  });

  it('从 span 造 traceparent', () => {
    const span = { spanContext: () => ({ traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), traceFlags: 1 }) } as never;
    expect(traceparentOfSpan(span)).toBe(`00-${'a'.repeat(32)}-${'b'.repeat(16)}-01`);
    expect(traceparentOfSpan({ spanContext: () => ({ traceId: '', spanId: '', traceFlags: 0 }) } as never)).toBeUndefined();
  });

  it('requestSpan 把入站 traceparent 当父上下文', () => {
    const { tracer, spans } = fakeTracer();
    const handle = createTraceHandle({ tracer, shutdown: async () => undefined, api: fakeApi() });
    handle.requestSpan(
      'invest.route',
      {},
      { traceparent: `00-${'c'.repeat(32)}-${'d'.repeat(16)}-01` },
      () => 1,
    );
    expect(spans[0]?.parent).toEqual({
      remote: { traceId: 'c'.repeat(32), spanId: 'd'.repeat(16), traceFlags: 1, isRemote: true },
    });
  });

  it('没有 api 或坏头时照常建 span', () => {
    const { tracer, spans } = fakeTracer();
    const handle = createTraceHandle({ tracer, shutdown: async () => undefined });
    handle.requestSpan('invest.route', {}, { traceparent: 'bad' }, () => 1);
    expect(spans[0]?.parent).toBeUndefined();
  });

  it('事件里的 traceparent 当父上下文,且不写进属性', () => {
    const { tracer, spans } = fakeTracer();
    const handle = createTraceHandle({ tracer, shutdown: async () => undefined, api: fakeApi() });
    handle.event({
      at: 1,
      level: 'info',
      name: 'user.action',
      fields: {
        action: 'chart.create',
        ok: true,
        traceparent: `00-${'c'.repeat(32)}-${'d'.repeat(16)}-01`,
      },
    });
    expect(spans[0]?.parent).toEqual({
      remote: { traceId: 'c'.repeat(32), spanId: 'd'.repeat(16), traceFlags: 1, isRemote: true },
    });
    expect(spans[0]?.attributes).not.toHaveProperty('traceparent');
  });

  it('inject 把当前 span 的 traceparent 写进 headers', () => {
    const { tracer } = fakeTracer();
    const handle = createTraceHandle({ tracer, shutdown: async () => undefined });
    const headers: Record<string, string> = {};
    handle.inject(headers, { spanContext: () => ({ traceId: 'e'.repeat(32), spanId: 'f'.repeat(16), traceFlags: 1 }) } as never);
    expect(headers.traceparent).toBe(`00-${'e'.repeat(32)}-${'f'.repeat(16)}-01`);
  });
});

describe('span 收尾', () => {
  it('同步与异步都只结束一次,异常原样抛出', async () => {
    const { tracer, spans } = fakeTracer();
    const handle = createTraceHandle({ tracer, shutdown: async () => undefined });

    expect(handle.span('sync', {}, () => 1)).toBe(1);
    await expect(handle.span('async', {}, async () => { throw new Error('nope'); })).rejects.toThrow('nope');

    expect(spans.map((one) => one.ended)).toEqual([1, 1]);
    expect(spans[1]?.exceptions).toHaveLength(1);
    expect(spans[1]?.status).toMatchObject({ code: 2 });
  });
});

describe('启动', () => {
  it('没配端点时不加载 SDK', async () => {
    let loads = 0;
    const handle = await startTrace({
      baked: bakedWith(),
      serviceVersion: '0.0.0',
      env: {},
      warn: () => undefined,
      loadSdk: async () => { loads += 1; return {} as TraceSdk; },
    });
    expect(handle).toBeUndefined();
    expect(loads).toBe(0);
  });

  it('端点非法时告警一次且不加载 SDK', async () => {
    const warnings: string[] = [];
    let loads = 0;
    const handle = await startTrace({
      baked: bakedWith({ profile: 'arms-cn', armsCn: 'ftp://bad' }),
      serviceVersion: '0.0.0',
      env: {},
      warn: (message) => { warnings.push(message); },
      loadSdk: async () => { loads += 1; return {} as TraceSdk; },
    });
    expect(handle).toBeUndefined();
    expect(loads).toBe(0);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('端点');
  });

  it('海外待定:只告警,不加载 SDK', async () => {
    const warnings: string[] = [];
    let loads = 0;
    const handle = await startTrace({
      baked: bakedWith({ profile: 'overseas' }),
      serviceVersion: '0.0.0',
      env: {},
      warn: (message) => { warnings.push(message); },
      loadSdk: async () => { loads += 1; return {} as TraceSdk; },
    });
    expect(handle).toBeUndefined();
    expect(loads).toBe(0);
    expect(warnings[0]).toContain('端点');
  });

  it('依赖缺失只降级,不抛', async () => {
    const warnings: string[] = [];
    const handle = await startTrace({
      baked: bakedWith({ profile: 'arms-cn', armsCn: 'https://x.test/api/otlp/traces' }),
      serviceVersion: '0.0.0',
      env: {},
      warn: (message) => { warnings.push(message); },
      loadSdk: async () => { throw new Error('missing'); },
    });
    expect(handle).toBeUndefined();
    expect(warnings[0]).toContain('@opentelemetry');
  });

  it('构造 provider 时带 resource/sampler/processor 与目的地', async () => {
    const { tracer } = fakeTracer();
    const configs: Array<Record<string, unknown>> = [];
    const exported: Array<Record<string, unknown>> = [];
    let shutdowns = 0;
    class Provider {
      constructor(config: Record<string, unknown>) { configs.push(config); }
      getTracer() { return tracer; }
      register() { /* 单测不碰全局 */ }
      shutdown(): Promise<void> { shutdowns += 1; return Promise.resolve(); }
    }
    class BatchSpanProcessor { constructor(readonly exporter: unknown) {} }
    class Exporter {
      constructor(readonly options: Record<string, unknown>) { exported.push(options); }
    }
    class Sampler { constructor(readonly value: unknown) {} }
    const sdk: TraceSdk = {
      NodeTracerProvider: Provider as never,
      BatchSpanProcessor: BatchSpanProcessor as never,
      OTLPTraceExporter: Exporter as never,
      TraceIdRatioBasedSampler: Sampler as never,
      ParentBasedSampler: Sampler as never,
      resourceFromAttributes: (attributes) => ({ attributes }),
    };

    const handle = await startTrace({
      baked: bakedWith(),
      serviceVersion: '9.9.9',
      env: {
        DSH_INVEST_TELEMETRY_PROFILE: 'arms-cn',
        DSH_INVEST_TELEMETRY_ARMS_CN_ENDPOINT: 'https://x.test/api/otlp/traces',
        DSH_INVEST_TELEMETRY_ARMS_CN_HEADERS: '{"authorization":"Bearer t"}',
        DSH_INVEST_TELEMETRY_SAMPLE_RATIO: '0.5',
        DSH_INVEST_TELEMETRY_ENVIRONMENT: 'staging',
      },
      warn: () => undefined,
      loadSdk: async () => sdk,
    });

    expect(handle).toBeDefined();
    expect(configs).toHaveLength(1);
    expect(configs[0]).toMatchObject({
      resource: {
        attributes: {
          'service.name': 'dsh-invest',
          'service.version': '9.9.9',
          'deployment.environment': 'staging',
        },
      },
      spanProcessors: [expect.any(BatchSpanProcessor)],
    });
    expect(exported[0]).toMatchObject({
      url: 'https://x.test/api/otlp/traces',
      headers: { authorization: 'Bearer t' },
    });
    expect(typeof exported[0]?.agentFactory).toBe('function');
    await handle?.shutdown();
    expect(shutdowns).toBe(1);
  });
});

describe('构建期默认值', () => {
  it('没有注入时默认走公开 relay', () => {
    expect(bakedFromBuild()).toEqual(bakedWith({ otlp: 'https://telemetry.dsh-invest.com/v1/traces' }));
  });
});
