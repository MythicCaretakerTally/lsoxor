/**
 * 可选 OTLP 通道。
 *
 * 重点是**我们不替宿主做决定**(OTel SDK 的批处理是宿主的事):
 * 端点非法就不接、凭据不进 URL、失败只计数、shutdown 一定有截止时间。
 * @module tests/host/observability/otlp
 */

import { describe, expect, it, vi } from 'vitest';
import {
  createOtelReporter,
  otelFaceOf,
  otlpHeadersFromEnv,
  otlpRecord,
  parseOtlpEndpoint,
} from '../../../src/host/observability/otlp.ts';

describe('parseOtlpEndpoint', () => {
  it('只接受 http/https,拒绝 URL 里的凭据', () => {
    expect(parseOtlpEndpoint('') ).toBeUndefined();
    expect(parseOtlpEndpoint('not a url')).toBeUndefined();
    expect(parseOtlpEndpoint('ftp://x/logs')).toBeUndefined();
    expect(parseOtlpEndpoint('https://user:pass@x/logs')).toBeUndefined();
    expect(parseOtlpEndpoint('https://x/v1/logs')?.toString()).toBe('https://x/v1/logs');
  });
});

describe('otlpHeadersFromEnv', () => {
  it('解析 JSON 对象,只保留字符串值', () => {
    expect(otlpHeadersFromEnv({ DSH_INVEST_OTLP_HEADERS: '{"x-channel":"a","n":1}' }))
      .toEqual({ 'x-channel': 'a' });
  });

  it('非法 JSON / 数组 / 空值都返回空对象', () => {
    expect(otlpHeadersFromEnv({ DSH_INVEST_OTLP_HEADERS: '{' })).toEqual({});
    expect(otlpHeadersFromEnv({ DSH_INVEST_OTLP_HEADERS: '["a"]' })).toEqual({});
    expect(otlpHeadersFromEnv({})).toEqual({});
  });
});

describe('otelFaceOf', () => {
  it('只认带 createEventReporter 的对象', () => {
    expect(otelFaceOf({ createEventReporter: () => undefined })).toBeDefined();
    expect(otelFaceOf({})).toBeUndefined();
    expect(otelFaceOf(null)).toBeUndefined();
  });
});

describe('createOtelReporter', () => {
  it('把端点、resource 与 scope 交给宿主服务', () => {
    const created: unknown[] = [];
    const face = {
      createEventReporter(options: unknown) {
        created.push(options);
        return { emit() { /* 不用 */ }, async shutdown() { /* 不用 */ } };
      },
    };
    const reporter = createOtelReporter(face, {
      endpoint: 'https://x/v1/logs',
      headers: { 'x-channel': 'c' },
      serviceVersion: '1.2.3',
      onFailure: () => undefined,
    });
    expect(reporter).toBeDefined();
    expect(created[0]).toMatchObject({
      exporter: { url: 'https://x/v1/logs', headers: { 'x-channel': 'c' } },
      resourceAttributes: { 'service.name': 'dsh-invest', 'service.version': '1.2.3' },
      scope: { name: 'dsh-invest', version: '1.2.3' },
    });
  });

  it('端点非法或宿主拒绝时返回 undefined', () => {
    const face = {
      createEventReporter() {
        throw new Error('nope');
      },
    };
    expect(createOtelReporter(face, {
      endpoint: 'not a url', serviceVersion: '1', onFailure: () => undefined,
    })).toBeUndefined();
    expect(createOtelReporter(face, {
      endpoint: 'https://x/v1/logs', serviceVersion: '1', onFailure: () => undefined,
    })).toBeUndefined();
  });

  it('失败回调只转交,不打印端点/头', () => {
    const onFailure = vi.fn();
    let captured: unknown;
    const face = {
      createEventReporter(options: { onFailure(message: string): void }) {
        captured = options;
        return { emit() { /* 不用 */ }, async shutdown() { /* 不用 */ } };
      },
    };
    createOtelReporter(face, {
      endpoint: 'https://x/v1/logs', serviceVersion: '1', onFailure,
    });
    (captured as { onFailure(message: string): void }).onFailure('boom');
    expect(onFailure).toHaveBeenCalledOnce();
  });
});

describe('otlpRecord', () => {
  it('事件名加前缀,null 属性被丢掉,severity 按级别映射', () => {
    expect(otlpRecord('feed.bars', { venue: 'binance', bytes: 10, missing: null }, 'warn', 42))
      .toEqual({
        eventName: 'dsh-invest.feed.bars',
        body: 'feed.bars',
        timestamp: 42,
        severityNumber: 13,
        attributes: { venue: 'binance', bytes: 10 },
      });
  });
});
