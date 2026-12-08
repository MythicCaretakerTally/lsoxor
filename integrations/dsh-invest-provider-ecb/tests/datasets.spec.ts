// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  DatasetError,
  ecbDatasets,
  hicpParamsOf,
  hicpPath,
  parseCsvSeries,
  policyRateParamsOf,
  policyRatePath,
  seriesIdOf,
  seriesUrl,
  yieldCurveParamsOf,
  yieldCurvePath,
} from '../src/host/datasets.ts';
import {
  DAY_INTERVAL_MS,
  MONTH_INTERVAL_MS,
  type MacroPayload,
} from '../src/shared/datasets.ts';

/**
 * 真实响应的一角（2026-11-28 抓取）：表头带完整 SDMX 维表列，行里 `TITLE_COMPL`
 * 的逗号被引号包住。测试只断言我们取的 `TIME_PERIOD` / `OBS_VALUE`。
 */
const YIELD_CURVE_CSV = `KEY,FREQ,REF_AREA,CURRENCY,PROVIDER_FM,INSTRUMENT_FM,PROVIDER_FM_ID,DATA_TYPE_FM,TIME_PERIOD,OBS_VALUE,OBS_STATUS,OBS_CONF,OBS_PRE_BREAK,OBS_COM,TIME_FORMAT,BREAKS,COLLECTION,COMPILING_ORG,DISS_ORG,DOM_SER_IDS,FM_CONTRACT_TIME,FM_COUPON_RATE,FM_IDENTIFIER,FM_LOT_SIZE,FM_MATURITY,FM_OUTS_AMOUNT,FM_PUT_CALL,FM_STRIKE_PRICE,PUBL_MU,PUBL_PUBLIC,UNIT_INDEX_BASE,COMPILATION,COVERAGE,DECIMALS,SOURCE_AGENCY,SOURCE_PUB,TITLE,TITLE_COMPL,UNIT,UNIT_MULT
YC.B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y,B,U2,EUR,4F,G_N_A,SV_C_YM,SR_10Y,2026-11-24,3.3120809567,A,F,,,P1D,,E,,,,,,,,,,,,,,,Technical notes are available at the following link: https://www.ecb.europa.eu/stats/financial_markets_and_interest_rates/euro_area_yield_curves/shared/pdf/technical_notes.pdf,,6,,,AAA yield curve - 10-year spot rate,"Euro area (changing composition) - Government bond, nominal, all issuers whose rating is triple A - Svensson model - continuous compounding - yield error minimisation - Yield curve spot rate, 10-year maturity",PCPA,0
YC.B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y,B,U2,EUR,4F,G_N_A,SV_C_YM,SR_10Y,2026-11-25,3.2591807487,A,F,,,P1D,,E,,,,,,,,,,,,,,,Technical notes are available at the following link: https://www.ecb.europa.eu/stats/financial_markets_and_interest_rates/euro_area_yield_curves/shared/pdf/technical_notes.pdf,,6,,,AAA yield curve - 10-year spot rate,"Euro area (changing composition) - Government bond, nominal, all issuers whose rating is triple A - Svensson model - continuous compounding - yield error minimisation - Yield curve spot rate, 10-year maturity",PCPA,0
YC.B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y,B,U2,EUR,4F,G_N_A,SV_C_YM,SR_10Y,2026-11-26,3.3053343107,A,F,,,P1D,,E,,,,,,,,,,,,,,,Technical notes are available at the following link: https://www.ecb.europa.eu/stats/financial_markets_and_interest_rates/euro_area_yield_curves/shared/pdf/technical_notes.pdf,,6,,,AAA yield curve - 10-year spot rate,"Euro area (changing composition) - Government bond, nominal, all issuers whose rating is triple A - Svensson model - continuous compounding - yield error minimisation - Yield curve spot rate, 10-year maturity",PCPA,0
`;

/**
 * 关键利率：阶梯序列，只在政策变动日有观测。
 *
 * fixture 是 DFR 的末尾三期（解析只按 `TIME_PERIOD` / `OBS_VALUE` 取列，与请求的
 * `rate` 无关；系列身份由参数决定）。
 */
const POLICY_RATE_CSV = `KEY,FREQ,REF_AREA,CURRENCY,PROVIDER_FM,INSTRUMENT_FM,PROVIDER_FM_ID,DATA_TYPE_FM,TIME_PERIOD,OBS_VALUE,OBS_STATUS,OBS_CONF,OBS_PRE_BREAK,OBS_COM,TIME_FORMAT,BREAKS,COLLECTION,COMPILING_ORG,DISS_ORG,DOM_SER_IDS,FM_CONTRACT_TIME,FM_COUPON_RATE,FM_IDENTIFIER,FM_LOT_SIZE,FM_MATURITY,FM_OUTS_AMOUNT,FM_PUT_CALL,FM_STRIKE_PRICE,PUBL_MU,PUBL_PUBLIC,UNIT_INDEX_BASE,COMPILATION,COVERAGE,DECIMALS,SOURCE_AGENCY,SOURCE_PUB,TITLE,TITLE_COMPL,UNIT,UNIT_MULT
FM.B.U2.EUR.4F.KR.DFR.LEV,B,U2,EUR,4F,KR,DFR,LEV,2025-06-11,2,A,F,,,P1D,,E,4F0,,,,,,,,,,,,,,,,7,,,Deposit facility - date of changes (raw data) - Level,"Euro area (changing composition) - Key interest rate - Deposit facility - date of changes (raw data) - Level - Euro, provided by ECB",PCPA,0
FM.B.U2.EUR.4F.KR.DFR.LEV,B,U2,EUR,4F,KR,DFR,LEV,2026-06-17,2.25,A,F,,,P1D,,E,4F0,,,,,,,,,,,,,,,,7,,,Deposit facility - date of changes (raw data) - Level,"Euro area (changing composition) - Key interest rate - Deposit facility - date of changes (raw data) - Level - Euro, provided by ECB",PCPA,0
FM.B.U2.EUR.4F.KR.DFR.LEV,B,U2,EUR,4F,KR,DFR,LEV,2026-09-16,2.5,A,F,,,P1D,,E,4F0,,,,,,,,,,,,,,,,7,,,Deposit facility - date of changes (raw data) - Level,"Euro area (changing composition) - Key interest rate - Deposit facility - date of changes (raw data) - Level - Euro, provided by ECB",PCPA,0
`;

/** HICP 同比：月频 `TIME_PERIOD` 就是 `YYYY-MM`；`OBS_COM` 里同样有引号包住的逗号。 */
const HICP_CSV = `KEY,FREQ,REF_AREA,ADJUSTMENT,ICP_ITEM,STS_INSTITUTION,ICP_SUFFIX,TIME_PERIOD,OBS_VALUE,OBS_STATUS,OBS_CONF,OBS_PRE_BREAK,OBS_COM,TIME_FORMAT,BREAKS,COLLECTION,COMPILING_ORG,DATA_COMP,DISS_ORG,DOM_SER_IDS,PUBL_ECB,PUBL_MU,PUBL_PUBLIC,UNIT_INDEX_BASE,COMPILATION,COVERAGE,DECIMALS,SOURCE_AGENCY,TITLE,TITLE_COMPL,UNIT,UNIT_MULT
ICP.M.U2.N.000000.4.ANR,M,U2,N,000000,4,ANR,2025-10,2.1,E,F,,,P1M,,A,,,,ICPT.M.VAL.HICP.RCH_A.EA.00.M,,,,,,,1,,HICP - Overall index,"Euro area (changing composition) - HICP - Overall index, Annual rate of change, Eurostat, Neither seasonally nor working day adjusted",PCCH,0
ICP.M.U2.N.000000.4.ANR,M,U2,N,000000,4,ANR,2025-11,2.1,A,F,,"As of 4 February 2026 onwards, the euro area HICP inflation will undergo major methodological changes, according to the announcement by Eurostat. On the same day, the ECB will also discontinue the current Indices of Consumer Prices - ICP dataset  and replace it with a new HICP dataset that will accurately reflect the methodological changes by Eurostat.",P1M,,A,,,,ICPT.M.VAL.HICP.RCH_A.EA.00.M,,,,,,,1,,HICP - Overall index,"Euro area (changing composition) - HICP - Overall index, Annual rate of change, Eurostat, Neither seasonally nor working day adjusted",PCCH,0
ICP.M.U2.N.000000.4.ANR,M,U2,N,000000,4,ANR,2025-12,1.9,A,F,,,P1M,,A,,,,ICPT.M.VAL.HICP.RCH_A.EA.00.M,,,,,,,1,,HICP - Overall index,"Euro area (changing composition) - HICP - Overall index, Annual rate of change, Eurostat, Neither seasonally nor working day adjusted",PCCH,0`;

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

function datasetOf(id: string): DatasetProvider {
  const found = ecbDatasets().find((one) => one.id === id);
  if (found === undefined) throw new Error(`没有 dataset ${id}`);
  return found;
}

describe('参数校验', () => {
  it('缺省值：10Y / DFR / U2，limit 250，无窗口', () => {
    expect(yieldCurveParamsOf({})).toEqual({ maturity: '10Y', limit: 250 });
    expect(policyRateParamsOf({})).toEqual({ rate: 'DFR', limit: 250 });
    expect(hicpParamsOf({})).toEqual({ area: 'U2', limit: 250 });
  });

  it('选择器大小写不敏感，统一成上游大写；from/to 原样透传', () => {
    expect(yieldCurveParamsOf({ maturity: '5y', from: '2026-11-01', to: '2026-11-26', limit: 30 }))
      .toEqual({ maturity: '5Y', from: '2026-11-01', to: '2026-11-26', limit: 30 });
    expect(policyRateParamsOf({ rate: 'mlf' })).toEqual({ rate: 'MLF', limit: 250 });
    expect(hicpParamsOf({ area: 'de', from: '2025-01', to: '2025-12' }))
      .toEqual({ area: 'DE', from: '2025-01', to: '2025-12', limit: 250 });
  });

  it('非法参数一律 bad-args', () => {
    const cases: Array<() => unknown> = [
      // 期限白名单：30Y 上游有，但没在这一版承诺。
      () => yieldCurveParamsOf({ maturity: '30Y' }),
      () => yieldCurveParamsOf({ maturity: '10' }),
      // 收益率曲线是日频：月/时间戳都不接受。
      () => yieldCurveParamsOf({ from: '2026-11' }),
      () => yieldCurveParamsOf({ from: '2026-11-26T00:00:00' }),
      () => yieldCurveParamsOf({ to: '2026-02-30' }),
      () => yieldCurveParamsOf({ from: '2026-11-26', to: '2026-11-01' }),
      () => policyRateParamsOf({ rate: 'EONIA' }),
      () => policyRateParamsOf({ from: 20261126 }),
      () => hicpParamsOf({ area: 'U' }),
      () => hicpParamsOf({ area: 'U$2' }),
      () => hicpParamsOf({ area: 'U2345' }),
      // HICP 是月频：不接受「某一天」。
      () => hicpParamsOf({ from: '2025-11-01' }),
      () => hicpParamsOf({ from: '2025-13' }),
      () => hicpParamsOf({ from: '2025-12', to: '2025-01' }),
      () => hicpParamsOf({ limit: 0 }),
      () => hicpParamsOf({ limit: 2001 }),
      () => hicpParamsOf({ limit: 1.5 }),
      () => hicpParamsOf({ limit: '250' }),
    ];
    for (const run of cases) {
      expect(run).toThrow(DatasetError);
      expect(run).toThrowError(expect.objectContaining({ code: 'bad-args' }));
    }
  });

  it('limit 边界 1 与 2000 都收', () => {
    expect(yieldCurveParamsOf({ limit: 1 }).limit).toBe(1);
    expect(yieldCurveParamsOf({ limit: 2000 }).limit).toBe(2000);
  });
});

describe('series key 与 URL', () => {
  it('三个数据流的路径形式与上游一致', () => {
    expect(yieldCurvePath({ maturity: '10Y', limit: 250 })).toBe('YC/B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y');
    expect(yieldCurvePath({ maturity: '2Y', limit: 250 })).toBe('YC/B.U2.EUR.4F.G_N_A.SV_C_YM.SR_2Y');
    // FM 的 FREQ 必须是 B（工作日）：写成 F 上游 404。
    expect(policyRatePath({ rate: 'DFR', limit: 250 })).toBe('FM/B.U2.EUR.4F.KR.DFR.LEV');
    expect(policyRatePath({ rate: 'MRO', limit: 250 })).toBe('FM/B.U2.EUR.4F.KR.MRR_FR.LEV');
    expect(policyRatePath({ rate: 'MLF', limit: 250 })).toBe('FM/B.U2.EUR.4F.KR.MLFR.LEV');
    expect(hicpPath({ area: 'U2', limit: 250 })).toBe('ICP/M.U2.N.000000.4.ANR');
    expect(hicpPath({ area: 'DE', limit: 250 })).toBe('ICP/M.DE.N.000000.4.ANR');
  });

  it('路径 → reading.id 用上游 KEY 的点分形式', () => {
    expect(seriesIdOf('YC/B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y')).toBe('YC.B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y');
    expect(seriesIdOf('FM/B.U2.EUR.4F.KR.DFR.LEV')).toBe('FM.B.U2.EUR.4F.KR.DFR.LEV');
  });

  it('URL：csvdata + limit 落成 lastNObservations，from/to 落成 startPeriod/endPeriod', () => {
    const url = new URL(seriesUrl(yieldCurvePath({ maturity: '10Y', limit: 250 }), { limit: 250 }));
    expect(url.origin).toBe('https://data-api.ecb.europa.eu');
    expect(url.pathname).toBe('/service/data/YC/B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y');
    expect(url.searchParams.get('format')).toBe('csvdata');
    expect(url.searchParams.get('lastNObservations')).toBe('250');
    expect(url.searchParams.has('startPeriod')).toBe(false);
    expect(url.searchParams.has('endPeriod')).toBe(false);

    const windowed = new URL(seriesUrl(hicpPath({ area: 'U2', limit: 30 }), {
      from: '2025-01',
      to: '2025-12',
      limit: 30,
    }));
    expect(windowed.pathname).toBe('/service/data/ICP/M.U2.N.000000.4.ANR');
    expect(windowed.searchParams.get('startPeriod')).toBe('2025-01');
    expect(windowed.searchParams.get('endPeriod')).toBe('2025-12');
    expect(windowed.searchParams.get('lastNObservations')).toBe('30');
  });
});

describe('CSV 解析', () => {
  it('日频：只取 TIME_PERIOD / OBS_VALUE，升序，值是百分数原值', () => {
    expect(parseCsvSeries(YIELD_CURVE_CSV, 'day')).toEqual([
      { date: '2026-11-24', value: 3.3120809567 },
      { date: '2026-11-25', value: 3.2591807487 },
      { date: '2026-11-26', value: 3.3053343107 },
    ]);
  });

  it('月频：TIME_PERIOD 原样是 YYYY-MM，不补成某一天', () => {
    const points = parseCsvSeries(HICP_CSV, 'month')!;
    expect(points.map((one) => one.date)).toEqual(['2025-10', '2025-11', '2025-12']);
    expect(points).toContainEqual({ date: '2025-11', value: 2.1 });
    // 只有 date/value 两个键：维表列不进载荷。
    expect(Object.keys(points[0]!)).toEqual(['date', 'value']);
  });

  it('关键利率：阶梯序列按变动日升序，整数与小数都读成同一类数', () => {
    const points = parseCsvSeries(POLICY_RATE_CSV, 'day')!;
    expect(points.map((one) => one.date)).toEqual(['2025-06-11', '2026-06-17', '2026-09-16']);
    expect(points.map((one) => one.value)).toEqual([2, 2.25, 2.5]);
  });

  it('引号里的逗号不拆列（上游 TITLE_COMPL / OBS_COM 就带逗号）', () => {
    const csv = [
      'KEY,OBS_COM,TIME_PERIOD,OBS_VALUE',
      'X,"as of 2026, the series moved",2026-11-26,3.3053',
    ].join('\n');
    expect(parseCsvSeries(csv, 'day')).toEqual([{ date: '2026-11-26', value: 3.3053 }]);
  });

  it('CRLF 行尾也认（上游 csvdata 用的就是 CRLF）', () => {
    expect(parseCsvSeries('KEY,TIME_PERIOD,OBS_VALUE\r\nX,2026-11-26,3.3\r\n', 'day'))
      .toEqual([{ date: '2026-11-26', value: 3.3 }]);
  });

  it('缺值是缺值：跳过而不是写 0', () => {
    const csv = [
      'TIME_PERIOD,OBS_VALUE,OBS_STATUS',
      '2026-11-25,3.25,A',
      '2026-11-26,,A',
      '2026-11-27,ND,A',
    ].join('\n');
    expect(parseCsvSeries(csv, 'day')).toEqual([{ date: '2026-11-25', value: 3.25 }]);
  });

  it('空体 / 只有表头 / 全缺值都是合法的空 points', () => {
    expect(parseCsvSeries('', 'day')).toEqual([]);
    expect(parseCsvSeries(' \n ', 'day')).toEqual([]);
    expect(parseCsvSeries('KEY,FREQ,TIME_PERIOD,OBS_VALUE', 'day')).toEqual([]);
    expect(parseCsvSeries('TIME_PERIOD,OBS_VALUE\n2025-11,', 'month')).toEqual([]);
  });

  it('缺列或日期形状变了 → undefined（不静默成空序列）', () => {
    expect(parseCsvSeries('FOO,BAR\n1,2', 'day')).toBeUndefined();
    expect(parseCsvSeries('TIME_PERIOD,OBS_VAL\n2026-11-26,3.3', 'day')).toBeUndefined();
    // 日频序列回来的是月频日期：形状变了。
    expect(parseCsvSeries(HICP_CSV, 'day')).toBeUndefined();
    expect(parseCsvSeries('not a csv at all', 'day')).toBeUndefined();
  });
});

describe('dataset 声明', () => {
  it('三个 id、百分数单位、日频 1h / 月频 6h', () => {
    const datasets = ecbDatasets();
    expect(datasets.map((one) => one.id)).toEqual(['ecb:yield-curve', 'ecb:policy-rate', 'ecb:hicp']);
    for (const dataset of datasets) {
      expect(dataset.title.zh).not.toBe('');
      expect(dataset.title.en).not.toBe('');
      expect(dataset.params).toBeDefined();
    }
    expect(datasetOf('ecb:yield-curve').minIntervalMs).toBe(DAY_INTERVAL_MS);
    expect(datasetOf('ecb:yield-curve').cacheTtlMs).toBe(DAY_INTERVAL_MS);
    expect(datasetOf('ecb:policy-rate').minIntervalMs).toBe(DAY_INTERVAL_MS);
    expect(datasetOf('ecb:policy-rate').cacheTtlMs).toBe(DAY_INTERVAL_MS);
    expect(datasetOf('ecb:hicp').minIntervalMs).toBe(MONTH_INTERVAL_MS);
    expect(datasetOf('ecb:hicp').cacheTtlMs).toBe(MONTH_INTERVAL_MS);
    expect(DAY_INTERVAL_MS).toBe(60 * 60 * 1000);
    expect(MONTH_INTERVAL_MS).toBe(6 * 60 * 60 * 1000);
  });
});

describe('read', () => {
  it('收益率曲线 → 一条 reading，请求带 UA 与 lastNObservations', async () => {
    const { port: egress, calls } = port(() => ({ body: YIELD_CURVE_CSV }));
    const payload = await datasetOf('ecb:yield-curve').read({
      params: { maturity: '10y', limit: 3 },
      port: egress,
      signal,
    }) as MacroPayload;

    expect(payload.readings).toHaveLength(1);
    expect(payload.readings[0]).toEqual({
      id: 'YC.B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y',
      label: 'AAA euro area yield curve - 10Y spot rate',
      unit: 'percent',
      points: [
        { date: '2026-11-24', value: 3.3120809567 },
        { date: '2026-11-25', value: 3.2591807487 },
        { date: '2026-11-26', value: 3.3053343107 },
      ],
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.headers?.['user-agent']).toContain('dsh-invest-provider-ecb');
    const url = new URL(calls[0]!.url);
    expect(url.searchParams.get('lastNObservations')).toBe('3');
    expect(url.searchParams.get('format')).toBe('csvdata');
  });

  it('关键利率：rate 进 series key，标签跟着变', async () => {
    const { port: egress, calls } = port(() => ({ body: POLICY_RATE_CSV }));
    const payload = await datasetOf('ecb:policy-rate').read({
      params: { rate: 'MRO', from: '2025-01-01', to: '2026-11-28' },
      port: egress,
      signal,
    }) as MacroPayload;

    expect(payload.readings[0]).toMatchObject({
      id: 'FM.B.U2.EUR.4F.KR.MRR_FR.LEV',
      label: 'ECB key interest rate - main refinancing operations (fixed rate)',
      unit: 'percent',
    });
    expect(payload.readings[0]!.points.at(-1)).toEqual({ date: '2026-09-16', value: 2.5 });
    const url = new URL(calls[0]!.url);
    // 频率维是 B：写成 F 会 404。
    expect(url.pathname).toBe('/service/data/FM/B.U2.EUR.4F.KR.MRR_FR.LEV');
    expect(url.searchParams.get('startPeriod')).toBe('2025-01-01');
    expect(url.searchParams.get('endPeriod')).toBe('2026-11-28');
  });

  it('HICP：area 进 series key，月频日期原样出门', async () => {
    const { port: egress } = port(() => ({ body: HICP_CSV }));
    const payload = await datasetOf('ecb:hicp').read({
      params: { area: 'u2', limit: 3 },
      port: egress,
      signal,
    }) as MacroPayload;

    expect(payload.readings[0]).toMatchObject({
      id: 'ICP.M.U2.N.000000.4.ANR',
      label: 'HICP overall index - annual rate (U2)',
      unit: 'percent',
    });
    expect(payload.readings[0]!.points.at(-1)).toEqual({ date: '2025-12', value: 1.9 });
    expect(payload.readings[0]!.points.every((one) => /^\d{4}-\d{2}$/.test(one.date))).toBe(true);
  });

  it('0 字节 / 空串是合法的空序列，不是错误', async () => {
    for (const body of [undefined, '']) {
      const { port: egress } = port(() => ({ body }));
      const payload = await datasetOf('ecb:hicp').read({
        params: { from: '2099-01' },
        port: egress,
        signal,
      }) as MacroPayload;
      expect(payload.readings).toHaveLength(1);
      expect(payload.readings[0]!.points).toEqual([]);
    }
  });

  it('429 → rate-limited', async () => {
    const { port: egress } = port(() => ({ status: 429, body: undefined }));
    await expect(datasetOf('ecb:yield-curve').read({ params: {}, port: egress, signal }))
      .rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('404（系列被搬走）→ not-covered', async () => {
    const { port: egress } = port(() => ({
      status: 404,
      body: { detail: 'No Series was returned for the query' },
    }));
    await expect(datasetOf('ecb:hicp').read({ params: { area: 'ZZ' }, port: egress, signal }))
      .rejects.toMatchObject({ code: 'not-covered' });
  });

  it('5xx / 非 CSV / 缺列 → upstream-error', async () => {
    for (const answer of [
      { status: 500, body: undefined },
      { status: 200, body: { detail: 'oops' } },
      { status: 200, body: 'FOO,BAR\n1,2\n' },
      { status: 200, body: 'TIME_PERIOD,OBS_VALUE\nnot-a-date,1\n' },
    ]) {
      const { port: egress } = port(() => answer);
      await expect(datasetOf('ecb:policy-rate').read({ params: {}, port: egress, signal }))
        .rejects.toMatchObject({ code: 'upstream-error' });
    }
  });

  it('出站抛错折成 upstream-error', async () => {
    const dataset = ecbDatasets({
      fetch: async () => { throw new Error('ECONNRESET'); },
    }).find((one) => one.id === 'ecb:yield-curve')!;
    await expect(dataset.read({ params: {}, port: port(() => ({ body: '' })).port, signal }))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});
