// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `chinamoney:ccpr`：人民币汇率中间价（最新一期静态 JSON）。
 */

import { describe, expect, it } from 'vitest';
import type { DatasetProvider, EgressPort } from 'dsh-invest';
import { chinamoneyDatasets, parseCcpr } from '../src/host/datasets.ts';
import { CCRP_DATASET, CCRP_URL } from '../src/shared/datasets.ts';
import { ChinamoneyError } from '../src/host/parse.ts';

/** 真实响应的一角（2026-12-04，美元/欧元/日元 + 两行不可用）。 */
const FIXTURE = {
  head: { rep_code: '200' },
  data: { lastDate: '2026-12-04 9:15', lastDateEn: '04/12/2026 9:15' },
  records: [
    { vrtCode: '1', price: '6.7050', bp: '2.00', bpDouble: -2, vrtName: '美元/人民币', vrtEName: 'USD/CNY', foreignCName: 'USD', isShow: true },
    { vrtCode: '2', price: '7.2255', bp: '192.00', bpDouble: -192, vrtName: '欧元/人民币', vrtEName: 'EUR/CNY', foreignCName: 'EUR', isShow: true },
    { vrtCode: '3', price: '4.1600', bp: '68.00', bpDouble: -68, vrtName: '100日元/人民币', vrtEName: '100JPY/CNY', foreignCName: 'JPY', isShow: true },
    { vrtCode: '4', price: '---', bp: '0', vrtName: '不展示', vrtEName: 'XXX/CNY', foreignCName: 'XXX', isShow: true },
    { vrtCode: '5', price: '1.0000', bp: '0', vrtName: '隐藏', vrtEName: 'YYY/CNY', foreignCName: 'YYY', isShow: false },
  ],
};

describe('parseCcpr', () => {
  it('日期与时刻、币种行、带符号的基点变动', () => {
    const payload = parseCcpr(FIXTURE);
    expect(payload).toEqual({
      date: '2026-12-04',
      time: '09:15',
      rows: [
        { code: 'USD', pair: 'USD/CNY', name: '美元/人民币', price: 6.705, changeBp: -2 },
        { code: 'EUR', pair: 'EUR/CNY', name: '欧元/人民币', price: 7.2255, changeBp: -192 },
        { code: 'JPY', pair: '100JPY/CNY', name: '100日元/人民币', price: 4.16, changeBp: -68 },
      ],
    });
  });

  it('价格写成 --- 或 isShow=false 的币种跳过，不是 0', () => {
    const payload = parseCcpr(FIXTURE);
    expect(payload.rows.some((one) => one.code === 'XXX')).toBe(false);
    expect(payload.rows.some((one) => one.code === 'YYY')).toBe(false);
  });

  it('缺 data / records / 发布时间是 upstream-error；一行都没有也是', () => {
    expect(() => parseCcpr({})).toThrow(ChinamoneyError);
    expect(() => parseCcpr({ data: {}, records: [] })).toThrow(/发布时间/);
    expect(() => parseCcpr({ data: { lastDate: '2026-12-04 9:15' }, records: [] })).toThrow(/一行/);
  });
});

/** 假出站面。 */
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
  const found = chinamoneyDatasets().find((one) => one.id === CCRP_DATASET);
  if (found === undefined) throw new Error('没有 chinamoney:ccpr');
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

describe('chinamoney:ccpr', () => {
  it('读静态 JSON，无参数', async () => {
    const { port, urls } = portOf(200, FIXTURE);
    const payload = await provider().read({
      params: {}, port, signal: new AbortController().signal,
    }) as { date: string; rows: unknown[] };
    expect(urls[0]).toBe(CCRP_URL);
    expect(payload.date).toBe('2026-12-04');
    expect(payload.rows).toHaveLength(3);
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
