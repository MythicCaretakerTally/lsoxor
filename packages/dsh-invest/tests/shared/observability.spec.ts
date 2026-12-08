// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 观测层配置模型。
 *
 * 这里钉的是「部署方开关」与「用户偏好」是两组不同的字段:前者非 volatile、
 * 不出现在设置卡片里;后者仍由 `PREF_FIELDS` 驱动。混在一起会让日志级别变成
 * 一个用户能点却没反应的开关。
 * @module tests/shared/observability
 */

import { describe, expect, test } from 'vitest';
import {
  DEFAULT_OBSERVABILITY,
  LOG_LEVELS,
  OBSERVABILITY_FIELDS,
  TELEMETRY_MODES,
  resolveObservability,
} from '../../src/shared/observability.ts';

describe('观测层默认值', () => {
  test('默认只写本机、info 级别、不出站', () => {
    expect(DEFAULT_OBSERVABILITY).toEqual({
      logLevel: 'info',
      telemetry: 'local',
      otlpEndpoint: '',
    });
    expect(LOG_LEVELS).toContain('off');
    expect(TELEMETRY_MODES).toContain('otlp');
  });

  test('字段名集合稳定(Config schema 逐项比对它)', () => {
    expect([...OBSERVABILITY_FIELDS]).toEqual(['logLevel', 'telemetry', 'otlpEndpoint']);
  });
});

describe('resolveObservability', () => {
  test('未配置时用默认值', () => {
    expect(resolveObservability(undefined)).toEqual(DEFAULT_OBSERVABILITY);
    expect(resolveObservability({})).toEqual(DEFAULT_OBSERVABILITY);
  });

  test('认识的值原样保留', () => {
    expect(resolveObservability({ logLevel: 'debug', telemetry: 'otlp', otlpEndpoint: ' https://x/v1/logs ' }))
      .toEqual({ logLevel: 'debug', telemetry: 'otlp', otlpEndpoint: 'https://x/v1/logs' });
  });

  test('不认识的值退回默认,而不是让入口加载失败', () => {
    expect(resolveObservability({ logLevel: 'verbose', telemetry: 'remote', otlpEndpoint: 42 }))
      .toEqual(DEFAULT_OBSERVABILITY);
  });

  test('所有级别都认识', () => {
    for (const level of LOG_LEVELS) {
      expect(resolveObservability({ logLevel: level }).logLevel).toBe(level);
    }
    for (const mode of TELEMETRY_MODES) {
      expect(resolveObservability({ telemetry: mode }).telemetry).toBe(mode);
    }
  });
});
