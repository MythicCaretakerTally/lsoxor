// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `chinamoney:shibor`：最新一期 SHIBOR（8 个期限 + 基点变动）。
 */

import { describe, expect, it } from 'vitest';
import type { DatasetProvider, EgressPort } from 'dsh-invest';
import { chinamoneyDatasets, parseShibor } from '../src/host/datasets.ts';
import { SHIBOR_DATASET, SHIBOR_URL } from '../src/shared/datasets.ts';
import { ChinamoneyError } from '../src/host/parse.ts';

/** 真实响应的一角（2026-12-04）。 */
const FIXTURE = {
  data: { showDateCN: '2026-12-04 11:00', showDateEN: '04/12/2026 11:00' },
  records: [
    { termCode: 'O/N', shibor: '1.2550', shibIdUpDown: '1.00', shibIdUpDownNum: -1, termCodePath: 'O/N' },
    { termCode: '1W', shibor: '1.2800', shibIdUpDown: '0.50', shibIdUpDownNum: -0.5, termCodePath: '1W' },
    { termCode: '1M', shibor: '1.3700', shibIdUpDown: '0.19', shibIdUpDownNum: -0.19, termCodePath: '1M' },
    { termCode: '1Y', shibor: '1.4290', shibIdUpDown: '0.21', shibIdUpDownNum: -0.21, termCodePath: '1Y' },
    { termCode: 'BROKEN', shibor: '---', shibIdUpDownNum: 0 },
  ],
};

describe('parseShibor', () => {
  it('日期时刻与 8 个期限（坏行跳过）', () => {
    const payload = parseShibor(FIXTURE);
    expect(payload.date).toBe('2026-12-04');
    expect(payload.time).toBe('11:00');
    expect(payload.rows).toEqual([
      { term: 'O/N', ratePct: 1.255, changeBp: -1 },
      { term: '1W', ratePct: 1.28, changeBp: -0.5 },
      { term: '1M', ratePct: 1.37, changeBp: -0.19 },
      { term: '1Y', ratePct: 1.429, changeBp: -0.21 },
    ]);
  });

  it('缺 data / records / 时刻是 upstream-error；一行都没有也是', () => {
    expect(() => parseShibor({})).toThrow(ChinamoneyError);
    expect(() => parseShibor({ data: {}, records: [] })).toThrow(/发布时刻/);
    expect(() => parseShibor({ data: { showDateCN: '2026-12-04 11:00' }, records: [] })).toThrow(/一行/);
  });
});

function portOf(status: number, body: unknown): { port: EgressPort; urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    port: {
      async fetchJson(url: string) {
        urls.push(url);
        return { status, body };
      },
    } as unknown as EgressPort,
  };
}

function provider(): DatasetProvider {
  const found = chinamoneyDatasets().find((one) => one.id === SHIBOR_DATASET);
  if (found === undefined) throw new Error('没有 chinamoney:shibor');
  return found;
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return (error as { code?: string }).code;
  }
}

describe('chinamoney:shibor', () => {
  it('读静态 JSON，无参数', async () => {
    const { port, urls } = portOf(200, FIXTURE);
    const payload = await provider().read({
      params: {}, port, signal: new AbortController().signal,
    }) as { date: string; rows: unknown[] };
    expect(urls[0]).toBe(SHIBOR_URL);
    expect(payload.date).toBe('2026-12-04');
    expect(payload.rows).toHaveLength(4);
  });

  it('429 折 rate-limited，5xx 折 upstream-error', async () => {
    expect(await codeOf(provider().read({
      params: {}, port: portOf(429, undefined).port, signal: new AbortController().signal,
    }))).toBe('rate-limited');
    expect(await codeOf(provider().read({
      params: {}, port: portOf(503, undefined).port, signal: new AbortController().signal,
    }))).toBe('upstream-error');
  });
});
