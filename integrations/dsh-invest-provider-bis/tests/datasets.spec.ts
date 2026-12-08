// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import {
  DatasetError,
  bisDatasets,
  bisUrl,
  paramsOf,
  parseBisCsv,
} from '../src/host/datasets.ts';
import type { MacroPayload } from '../src/shared/datasets.ts';

/** 真实响应的一角（2026-11-28 抓取，列名与写法按上游原文）。 */
const CBPOL_HEADER = 'FREQ,REF_AREA,UNIT_MEASURE,UNIT_MULT,TIME_FORMAT,COMPILATION,DECIMALS,SOURCE_REF,SUPP_INFO_BREAKS,TITLE,TIME_PERIOD,OBS_VALUE,OBS_STATUS,OBS_CONF,OBS_PRE_BREAK';
const CBPOL = [
  CBPOL_HEADER,
  'D,US,368,0,,mid-point of the Fed target rate,4,US Federal Reserve System,,Central bank policy rates - United States,2026-11-23,3.875,A,F,',
  'D,US,368,0,,mid-point of the Fed target rate,4,US Federal Reserve System,,Central bank policy rates - United States,2026-11-24,3.875,A,F,',
].join('\n');

/** 印度某几期没有值：上游写 `NaN`，不能当 0。 */
const CBPOL_NAN = [
  CBPOL_HEADER,
  'D,IN,368,0,,mid-point of the policy corridor,4,Reserve Bank of India,,Central bank policy rates - India,2026-10-18,5.5,A,F,',
  'D,IN,368,0,,mid-point of the policy corridor,4,Reserve Bank of India,,Central bank policy rates - India,2026-10-19,NaN,M,F,',
].join('\n');

/** 信贷/GDP：同一期有 actual ratio / HP trend / gap 三条序列，行是交错的。 */
const CREDIT_GAP_HEADER = 'FREQ,BORROWERS_CTY,TC_BORROWERS,TC_LENDERS,CG_DTYPE,COLLECTION,DECIMALS,UNIT_MEASURE,UNIT_MULT,TIME_FORMAT,TITLE_TS,TIME_PERIOD,OBS_VALUE,OBS_STATUS,OBS_CONF,OBS_PRE_BREAK';
const CREDIT_GAP = [
  CREDIT_GAP_HEADER,
  'Q,US,P,A,A,E,1,770,0,,,2025-Q4,140.21234263293,A,F,',
  'Q,US,P,A,B,E,1,770,0,,,2025-Q4,151.7983,A,F,',
  'Q,US,P,A,C,E,1,770,0,,,2025-Q4,-11.586,A,F,',
  'Q,US,P,A,A,E,1,770,0,,,2026-Q1,139.67804445996,A,F,',
  'Q,US,P,A,B,E,1,770,0,,,2026-Q1,150.9985,A,F,',
  'Q,US,P,A,C,E,1,770,0,,,2026-Q1,-11.3204,A,F,',
].join('\n');

/** 房价：`VALUE` 是实际/名义，`UNIT_MEASURE` 628 是指数、771 是百分比变化。 */
const SPP_HEADER = 'FREQ,REF_AREA,VALUE,UNIT_MEASURE,UNIT_MULT,BREAKS,COVERAGE,TITLE_TS,TIME_PERIOD,OBS_VALUE,OBS_STATUS,OBS_CONF,OBS_PRE_BREAK';
const SPP = [
  SPP_HEADER,
  'Q,US,R,628,0,,,,2026-Q1,156.5339,A,F,',
  'Q,US,R,771,0,,,,2026-Q1,-1.958,A,F,',
  'Q,US,N,628,0,,,,2026-Q1,235.0402,A,F,',
  'Q,US,N,771,0,,,,2026-Q1,0.6759,A,F,',
  'Q,US,R,628,0,,,,2026-Q2,154.2147,A,F,',
  'Q,US,R,771,0,,,,2026-Q2,-2.6025,A,F,',
  'Q,US,N,628,0,,,,2026-Q2,236.2362,A,F,',
  'Q,US,N,771,0,,,,2026-Q2,1.1603,A,F,',
].join('\n');

/** 实际有效汇率：月频，`TIME_PERIOD` 是 `YYYY-MM`。 */
const EER_HEADER = 'FREQ,EER_TYPE,EER_BASKET,REF_AREA,UNIT_MEASURE,TIME_FORMAT,COLLECTION,TITLE_TS,TIME_PERIOD,OBS_VALUE,OBS_STATUS,OBS_CONF,OBS_PRE_BREAK';
const EER = [
  EER_HEADER,
  'M,R,B,US,882,,A,United States - Real - Broad (64 economies),2026-09,107.11,A,F,',
  'M,R,B,US,882,,A,United States - Real - Broad (64 economies),2026-10,108.89,A,F,',
].join('\n');

function port(handler: (url: string) => { status?: number; body: unknown }): {
  port: EgressPort;
  calls: Array<{ url: string; headers?: Readonly<Record<string, string>> }>;
} {
  const calls: Array<{ url: string; headers?: Readonly<Record<string, string>> }> = [];
  return {
    calls,
    port: {
      async fetchJson(url: string, init?: { headers?: Readonly<Record<string, string>> }) {
        calls.push({ url, ...(init?.headers === undefined ? {} : { headers: init.headers }) });
        const { status = 200, body } = handler(url);
        return { status, body };
      },
    },
  };
}

const signal = new AbortController().signal;

const providerOf = (id: string) => bisDatasets().find((one) => one.id === id)!;

describe('paramsOf', () => {
  it('缺省 area=US / limit=60；区域去空白并大写', () => {
    expect(paramsOf({})).toEqual({ area: 'US', limit: 60 });
    expect(paramsOf({ area: ' xm ' })).toEqual({ area: 'XM', limit: 60 });
    expect(paramsOf({ area: 'JP', limit: 1 })).toEqual({ area: 'JP', limit: 1 });
    expect(paramsOf({ area: 'US', limit: 500 })).toEqual({ area: 'US', limit: 500 });
  });

  it('区域形状 / limit 越界 → bad-args', () => {
    const cases = [
      { area: '' },
      { area: 'usa1' },
      { area: 'U' },
      { area: 42 },
      { limit: 0 },
      { limit: 501 },
      { limit: 1.5 },
      { limit: '60' },
    ];
    for (const params of cases) {
      expect(() => paramsOf(params)).toThrow(DatasetError);
    }
    for (const params of cases) {
      try {
        paramsOf(params);
      } catch (error) {
        expect((error as DatasetError).code).toBe('bad-args');
      }
    }
  });
});

describe('bisUrl', () => {
  it('统一端点：format=csv 与显式 lastNObservations', () => {
    expect(bisUrl('WS_CBPOL', 'D.US', 60)).toBe(
      'https://stats.bis.org/api/v1/data/WS_CBPOL/D.US/all?format=csv&lastNObservations=60',
    );
    expect(bisUrl('WS_EER', 'M.R.B.XM', 5)).toBe(
      'https://stats.bis.org/api/v1/data/WS_EER/M.R.B.XM/all?format=csv&lastNObservations=5',
    );
  });
});

describe('parseBisCsv', () => {
  it('日频：一条 reading，日期与数值原样', () => {
    const payload = parseBisCsv('bis:policy-rate', 'US', CBPOL)!;
    expect(payload.readings).toHaveLength(1);
    expect(payload.readings[0]).toEqual({
      id: 'D.US',
      label: 'Central bank policy rate (end of period) — US',
      unit: 'percent',
      points: [
        { date: '2026-11-23', value: 3.875 },
        { date: '2026-11-24', value: 3.875 },
      ],
    });
  });

  it('季频 `YYYY-Qn` 原样输出，三条序列各归各的、升序', () => {
    const payload = parseBisCsv('bis:credit-gap', 'US', CREDIT_GAP)!;
    expect(payload.readings.map((one) => one.id)).toEqual([
      'Q.US.P.A.A.E',
      'Q.US.P.A.B.E',
      'Q.US.P.A.C.E',
    ]);
    expect(payload.readings.map((one) => one.unit)).toEqual(['percent', 'percent', 'percent']);
    expect(payload.readings[1]!.points).toEqual([
      { date: '2025-Q4', value: 151.7983 },
      { date: '2026-Q1', value: 150.9985 },
    ]);
    expect(payload.readings[2]!.points.at(-1)).toEqual({ date: '2026-Q1', value: -11.3204 });
  });

  it('房价只留指数（UNIT_MEASURE=628），实际/名义分开', () => {
    const payload = parseBisCsv('bis:house-price', 'US', SPP)!;
    expect(payload.readings.map((one) => one.id)).toEqual(['Q.US.R.628', 'Q.US.N.628']);
    expect(payload.readings.map((one) => one.unit)).toEqual(['index', 'index']);
    expect(payload.readings[0]!.points).toEqual([
      { date: '2026-Q1', value: 156.5339 },
      { date: '2026-Q2', value: 154.2147 },
    ]);
    expect(payload.readings[1]!.points.at(-1)).toEqual({ date: '2026-Q2', value: 236.2362 });
  });

  it('月频 `YYYY-MM` 原样输出', () => {
    const payload = parseBisCsv('bis:reer', 'US', EER)!;
    expect(payload.readings[0]!.points).toEqual([
      { date: '2026-09', value: 107.11 },
      { date: '2026-10', value: 108.89 },
    ]);
    expect(payload.readings[0]!.id).toBe('M.R.B.US');
    expect(payload.readings[0]!.unit).toBe('index');
  });

  it('NaN 不当 0：该期直接不进 points', () => {
    const payload = parseBisCsv('bis:policy-rate', 'IN', CBPOL_NAN)!;
    expect(payload.readings[0]!.points).toEqual([{ date: '2026-10-18', value: 5.5 }]);
  });

  it('空序列是合法的：只有表头时每条 reading 都在，points 为空', () => {
    const payload = parseBisCsv('bis:credit-gap', 'US', CREDIT_GAP_HEADER)!;
    expect(payload.readings.map((one) => one.id)).toEqual([
      'Q.US.P.A.A.E',
      'Q.US.P.A.B.E',
      'Q.US.P.A.C.E',
    ]);
    expect(payload.readings.every((one) => one.points.length === 0)).toBe(true);
  });

  it('带引号的字段（标题里有逗号）不挤掉 TIME_PERIOD', () => {
    const csv = [
      'FREQ,REF_AREA,TITLE,TIME_PERIOD,OBS_VALUE',
      'D,US,"rates - United States, daily",2026-11-24,3.875',
    ].join('\n');
    expect(parseBisCsv('bis:policy-rate', 'US', csv)!.readings[0]!.points).toEqual([
      { date: '2026-11-24', value: 3.875 },
    ]);
  });

  it('缺 TIME_PERIOD / OBS_VALUE 列、或全部行认不出 → undefined', () => {
    expect(parseBisCsv('bis:policy-rate', 'US', 'FREQ,REF_AREA\nD,US')).toBeUndefined();
    // 维度取值变了（CG_DTYPE 只剩 D）：不能当成「空序列」。
    const drifted = [CREDIT_GAP_HEADER, 'Q,US,P,A,D,E,1,770,0,,,2026-Q1,1,A,F,'].join('\n');
    expect(parseBisCsv('bis:credit-gap', 'US', drifted)).toBeUndefined();
    // 行数对不上表头也只是坏行，整个响应里没有一行能用。
    expect(parseBisCsv('bis:policy-rate', 'US', `${CBPOL_HEADER}\nD,US`)).toBeUndefined();
  });
});

describe('read', () => {
  const readOf = (
    id: string,
    handler: (url: string) => { status?: number; body: unknown },
    params: Readonly<Record<string, unknown>>,
  ) => {
    const { port: egress, calls } = port(handler);
    return { payload: providerOf(id).read({ params, port: egress, signal }), calls };
  };

  it('四个 dataset 的 flow / key / UA / 观测数上限', async () => {
    const cases = [
      ['bis:policy-rate', {}, 'WS_CBPOL', 'D.US', CBPOL],
      ['bis:credit-gap', { area: 'xm' }, 'WS_CREDIT_GAP', 'Q.XM', CREDIT_GAP],
      ['bis:house-price', { area: 'JP' }, 'WS_SPP', 'Q.JP', SPP],
      ['bis:reer', { limit: 5 }, 'WS_EER', 'M.R.B.US', EER],
    ] as const;
    for (const [id, params, flow, key, body] of cases) {
      const { payload, calls } = readOf(id, () => ({ body }), params);
      await payload;
      expect(calls).toHaveLength(1);
      const url = new URL(calls[0]!.url);
      expect(url.origin).toBe('https://stats.bis.org');
      expect(url.pathname).toBe(`/api/v1/data/${flow}/${key}/all`);
      expect(url.searchParams.get('format')).toBe('csv');
      expect(url.searchParams.get('lastNObservations'))
        .toBe('limit' in params ? String(params.limit) : '60');
      expect(calls[0]!.headers?.['user-agent']).toContain('dsh-invest-provider-bis');
    }
  });

  it('200 → 载荷', async () => {
    const { payload } = readOf('bis:policy-rate', () => ({ body: CBPOL }), { area: 'US' });
    const data = await payload as MacroPayload;
    expect(data.readings[0]!.points.at(-1)).toEqual({ date: '2026-11-24', value: 3.875 });
  });

  it('HTTP 404（flow 改名 / 区域不在覆盖范围）→ not-covered', async () => {
    const { payload } = readOf('bis:policy-rate', () => ({ status: 404, body: 'No Dataflow exists' }), {});
    await expect(payload).rejects.toMatchObject({ code: 'not-covered' });
  });

  it('429 → rate-limited；5xx / 非 CSV / 坏形状 → upstream-error', async () => {
    const cases = [
      [429, null, 'rate-limited'],
      [500, null, 'upstream-error'],
      [200, { message: 'no' }, 'upstream-error'],
      [200, 'FREQ,REF_AREA\nD,US', 'upstream-error'],
    ] as const;
    for (const [status, body, code] of cases) {
      const { payload } = readOf('bis:policy-rate', () => ({ status, body }), {});
      await expect(payload).rejects.toMatchObject({ code });
    }
  });

  it('出站抛错折成 upstream-error', async () => {
    const provider = bisDatasets({
      fetch: async () => { throw new Error('ECONNRESET'); },
    }).find((one) => one.id === 'bis:reer')!;
    await expect(provider.read({ params: {}, port: port(() => ({ body: '' })).port, signal }))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});

describe('provider 声明', () => {
  it('日频 1 小时、月/季频 6 小时，参数表只有 area 与 limit', () => {
    const intervals = new Map(bisDatasets().map((one) => [
      one.id,
      [one.minIntervalMs, one.cacheTtlMs, Object.keys(one.params ?? {}).sort()],
    ]));
    expect(intervals.get('bis:policy-rate')).toEqual([3_600_000, 3_600_000, ['area', 'limit']]);
    for (const id of ['bis:credit-gap', 'bis:house-price', 'bis:reer']) {
      expect(intervals.get(id)).toEqual([21_600_000, 21_600_000, ['area', 'limit']]);
    }
  });
});
