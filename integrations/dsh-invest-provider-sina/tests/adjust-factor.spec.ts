// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 新浪复权因子：个股比例口径、基金份额折算口径、符号路由与错误分类。
 */

import { describe, expect, it } from 'vitest';
import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import {
  adjustFactorUrl,
  parseAdjustFactor,
  sinaAdjustCodeOf,
  sinaDatasets,
} from '../src/host/datasets.ts';
import { SINA_ADJUST_FACTOR_DATASET } from '../src/shared/datasets.ts';

function provider(): DatasetProvider {
  const found = sinaDatasets().find((one) => one.id === SINA_ADJUST_FACTOR_DATASET);
  if (found === undefined) throw new Error('没有 sina:adjust-factor');
  return found;
}

/** 一串因子文件：`var <symbol><kind>=<json>`，末尾挂一段 base64 块注释。 */
function file(symbol: string, kind: string, json: unknown): string {
  return `var ${symbol}${kind}=${JSON.stringify(json)};/*${'YWJjMTIz' + 'AA=='.repeat(8)}*/\n`;
}

function bytesPort(text: string, status = 200): { port: EgressPort; calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    port: {
      async fetchJson(url: string) {
        calls.push(url);
        return { status, body: undefined, bytes: new TextEncoder().encode(text) };
      },
    },
  };
}

function read(
  ctxPort: EgressPort,
  params: Record<string, unknown>,
  found: DatasetProvider = provider(),
): Promise<unknown> {
  return found.read({
    params,
    port: ctxPort,
    signal: new AbortController().signal,
  } as DatasetReadContext);
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return (error as { code?: string }).code;
  }
}

/** 个股：上游按日期倒序给，因子是比例。 */
const STOCK = file('sh600519', 'qfq', {
  total: 3,
  data: [
    { d: '2026-06-26', f: '1.000000' },
    { d: '2025-06-27', f: '1.012000' },
    { d: '1900-01-01', f: '8.882513' },
  ],
});

/** 基金：`f` 恒为 1，真正起作用的是 `s`（份额折算）与 `u`（每份分红）。 */
const FUND = file('sh510300', 'qfq', {
  total: 2,
  data: [
    { d: '2020-01-02', f: 1, s: 2, u: 0.4 },
    { d: '1900-01-01', f: 1, s: 1, u: 0 },
  ],
});

describe('sina:adjust-factor 解析', () => {
  it('个股：截到配平处、丢掉 base64 注释、升序输出', async () => {
    const { port } = bytesPort(STOCK);
    const payload = await read(port, { ticker: '600519' }) as {
      symbol: string; kind: string; mode: string; rows: unknown[];
    };
    expect(payload.symbol).toBe('sh600519');
    expect(payload.kind).toBe('qfq');
    expect(payload.mode).toBe('stock');
    expect(payload.rows).toEqual([
      { date: '1900-01-01', factor: 8.882513 },
      { date: '2025-06-27', factor: 1.012 },
      { date: '2026-06-26', factor: 1 },
    ]);
  });

  it('基金：保留 split / dividend，mode=fund', () => {
    const payload = parseAdjustFactor(FUND, 'sh510300', 'qfq');
    expect(payload.mode).toBe('fund');
    expect(payload.rows).toEqual([
      { date: '1900-01-01', factor: 1, split: 1, dividend: 0 },
      { date: '2020-01-02', factor: 1, split: 2, dividend: 0.4 },
    ]);
  });

  it('hfq 与 qfq 走同一个文件模板，kind 原样回显', async () => {
    const { port, calls } = bytesPort(file('sz000001', 'hfq', { data: [{ d: '1900-01-01', f: 1 }] }));
    const payload = await read(port, { ticker: '000001', kind: 'hfq' }) as { kind: string; symbol: string };
    expect(payload.kind).toBe('hfq');
    expect(payload.symbol).toBe('sz000001');
    expect(calls[0]).toBe('https://finance.sina.com.cn/realstock/company/sz000001/hfq.js');
  });

  it('空 data 是 not-covered（北交所与部分基金不提供）', async () => {
    const { port } = bytesPort(file('bj920982', 'qfq', { data: [] }));
    expect(await codeOf(read(port, { ticker: '920982' }))).toBe('not-covered');
  });

  it('口径混杂 / 日期重复 / 因子非正是 upstream-error', () => {
    const mixed = file('sh600519', 'qfq', {
      data: [{ d: '2020-01-02', f: 1, s: 2, u: 0.4 }, { d: '1900-01-01', f: 1 }],
    });
    expect(() => parseAdjustFactor(mixed, 'sh600519', 'qfq')).toThrow();

    const duplicated = file('sh600519', 'qfq', {
      data: [{ d: '2020-01-02', f: 1 }, { d: '2020-01-02', f: 2 }],
    });
    expect(() => parseAdjustFactor(duplicated, 'sh600519', 'qfq')).toThrow();

    const zero = file('sh600519', 'qfq', { data: [{ d: '2020-01-02', f: 0 }] });
    expect(() => parseAdjustFactor(zero, 'sh600519', 'qfq')).toThrow();

    const noBrace = 'var sh600519qfq=null;';
    expect(() => parseAdjustFactor(noBrace, 'sh600519', 'qfq')).toThrow();
  });
});

describe('sina:adjust-factor 路由与错误', () => {
  it('代码前缀：92 先于 9 判，900 仍是沪市', () => {
    expect(sinaAdjustCodeOf('600519')).toBe('sh600519');
    expect(sinaAdjustCodeOf('000001')).toBe('sz000001');
    expect(sinaAdjustCodeOf('920982')).toBe('bj920982');
    expect(sinaAdjustCodeOf('832982')).toBe('bj832982');
    expect(sinaAdjustCodeOf('900901')).toBe('sh900901');
    expect(sinaAdjustCodeOf('510300')).toBe('sh510300');
    expect(sinaAdjustCodeOf('sh000001')).toBe('sh000001');
    expect(sinaAdjustCodeOf('SH600519')).toBe('sh600519');
    expect(sinaAdjustCodeOf('600519.SH')).toBeUndefined();
    expect(sinaAdjustCodeOf('茅台')).toBeUndefined();
  });

  it('ticker / kind 不合法是 bad-args', async () => {
    const { port } = bytesPort(STOCK);
    expect(await codeOf(read(port, {}))).toBe('bad-args');
    expect(await codeOf(read(port, { ticker: '600519.SH' }))).toBe('bad-args');
    expect(await codeOf(read(port, { ticker: '600519', kind: 'none' }))).toBe('bad-args');
  });

  it('404 折 not-covered，429 折 rate-limited，5xx 折 upstream-error', async () => {
    const notFound = provider();
    const missing = await read(bytesPort('', 404).port, { ticker: '920982' }, notFound)
      .catch((thrown: unknown) => thrown);
    expect(notFound.classifyError?.(missing)).toBe('not-covered');

    const limited = provider();
    const tooMany = await read(bytesPort('', 429).port, { ticker: '600519' }, limited)
      .catch((thrown: unknown) => thrown);
    expect(limited.classifyError?.(tooMany)).toBe('rate-limited');

    const broken = provider();
    const serverError = await read(bytesPort('', 502).port, { ticker: '600519' }, broken)
      .catch((thrown: unknown) => thrown);
    expect(broken.classifyError?.(serverError)).toBe('upstream-error');
  });

  it('URL 构造', () => {
    expect(adjustFactorUrl('sh600519', 'qfq'))
      .toBe('https://finance.sina.com.cn/realstock/company/sh600519/qfq.js');
  });
});
