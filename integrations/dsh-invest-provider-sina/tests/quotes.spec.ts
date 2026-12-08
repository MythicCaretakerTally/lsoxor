// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import {
  convertiblesLimitOf,
  DatasetError,
  etfQuotesLimitOf,
  etfQuotesSortOf,
  parseAssignments,
  parseConvertiblesPayload,
  parseEtfQuotesPayload,
  parseQuotesPayload,
  parseSinaQuote,
  sinaConvertiblesUrl,
  sinaDatasets,
  sinaEtfQuotesUrl,
  sinaQuotesUrl,
} from '../src/host/datasets.ts';
import {
  CONVERTIBLES_DEFAULT_LIMIT,
  SINA_A_SHARE_MOVERS_DATASET,
  SINA_CONVERTIBLES_DATASET,
  SINA_CONVERTIBLES_URL,
  SINA_ETF_QUOTES_DATASET,
  SINA_FUTURES_ASSETS,
  SINA_FUTURES_DATASET,
  SINA_HK_ASSETS,
  SINA_HK_DATASET,
  SINA_METALS_ASSETS,
  SINA_METALS_DATASET,
  SINA_WORLD_INDICES_DATASET,
  SINA_REFERER,
  SINA_US_ASSETS,
  SINA_US_DATASET,
  type SinaConvertiblesPayload,
  type SinaEtfQuotesPayload,
  type SinaQuotesPayload,
} from '../src/shared/datasets.ts';

/**
 * 真实响应（2026-11-21 抓取）。上游是 GBK，但本包只读 ASCII 的数值列，fixture 用
 * UTF-8 写不影响解析；中文名本来就不进载荷。`gb_$dji` / `gb_$inx` 的 `$` 是上游
 * 代码的一部分。
 */
const HK_HSI = 'var hq_str_rt_hkHSI="HSI,恒生指数,22482.390,22841.619,22593.510,22307.420,22410.801,-430.820,-1.890,0.000,0.000,270299646.695,14567129867,0.000,0.000,28056.100,22518.000,2026/11/20,16:09:27,,,,,,";';
const HK_00700 = 'var hq_str_rt_hk00700="TENCENT,腾讯控股,341.000,348.400,349.600,339.600,344.000,-4.400,-1.263,343.800,344.000,14089992865.680,41094469,12.500,0.000,631.641,339.600,2026/11/20,16:08:36,100|0,N|Y|Y,343.600|326.600|360.600,0|||0.000|0.000|0.000, |0,Y";';
const US_DJI = 'var hq_str_gb_$dji="道琼斯,48917.9883,-0.36,2026-11-21 00:42:24,-179.0700,49071.8203,49594.8984,48914.7383,54744.3281,45057.2812,380119908,710393235,0,0.00,--,0.00,0.00,0.00,0.00,0,0,0.0000,0.00,0.0000,,Nov 20 11:42AM EST,49097.0586,0,1,2026";';
const US_AAPL = 'var hq_str_gb_aapl="苹果,346.2700,-0.84,2026-11-21 00:42:38,-2.9400,352.8650,354.3400,346.2600,360.8300,242.3500,22036526,39238490,5032058660793,8.30,41.720000,0.00,0.00,0.00,0.00,14532181999,63,0.0000,0.00,0.00,,Nov 20 11:42AM EST,349.2100,0,1,2026,7709978649.0000,0.0000,0.0000,0.0000,0.0000,349.2100,0,0";';
const HF_GC = 'var hq_str_hf_GC="3542.890,,3546.200,3546.400,3638.100,3514.900,00:42:43,3685.500,3633.800,0,1,11,2026-11-21,纽约黄金,0";';
const HF_XAU = 'var hq_str_hf_XAU="3544.96,3625.010,3544.96,3545.31,3636.63,3514.62,00:42:00,3625.01,3628.88,0,0,0,2026-11-21,伦敦金（现货黄金）";';
const NF_AU0 = 'var hq_str_nf_AU0="黄金连续,004244,771.000,773.660,760.360,0.000,764.780,764.860,764.840,0.000,778.640,2,1,154037.000,114382,沪,黄金,2026-11-21,1,,,,,,,,,768.010,764.760,2,764.700,1,764.660,1,764.540,3,764.880,2,765.000,1,765.100,2,765.120,2";';
const NF_IF0 = 'var hq_str_nf_IF0="3889.800,3889.800,3836.000,3869.000,103707,400258664.200,188038.000,3869.000,0.000,4307.200,3524.400,0.000,0.000,3925.800,3915.800,185046.000,3868.600,1,0.000,0,0.000,0,0.000,0,0.000,0,3869.000,2,0.000,0,0.000,0,0.000,0,0.000,0,2026-11-20,15:00:00,400,1,,,,,,,,,3859.514,沪深300指数期货连续";';

const HF_A50 = 'var hq_str_hf_CHA50CFD="12551.780,,12552.000,12553.000,12669.000,12550.000,02:12:01,12623.000,12623.000,1019690,5,9,2026-11-21,富时A50期指连续,0";';
const HF_HSI = 'var hq_str_hf_HSI="22202.400,,22200.000,22205.000,22406.000,22188.000,02:11:14,22411.000,22405.000,19599,5,3,2026-11-21,恒生指数期货,0";';
const HF_YM = 'var hq_str_hf_YM="48756.690,,48758.000,48761.000,49656.000,48738.000,02:12:02,49180.000,49237.000,0,2,3,2026-11-21,道琼斯指数期货,0";';
const HF_NK = 'var hq_str_hf_NK="55170.200,,55170.000,55185.000,57150.000,55115.000,02:12:00,56555.000,56460.000,46999,1,3,2026-11-21,日经225指数期货,0";';
const NF_IC0 = 'var hq_str_nf_IC0="6069.800,6093.800,5891.600,5902.000,155810,931548032.800,190090.000,5902.000,0.000,6799.000,5563.000,0.000,0.000,6179.000,6181.000,181398.000,5902.000,68,0.000,0,0.000,0,0.000,0,0.000,0,5904.600,1,0.000,0,0.000,0,0.000,0,0.000,0,2026-11-20,15:00:00,1,1,,,,,,,,,5978.744,中证500指数期货连续";';
const NF_IH0 = 'var hq_str_nf_IH0="2701.000,2727.400,2669.000,2721.600,59501,160387162.600,79153.000,2721.600,0.000,2997.200,2452.400,0.000,0.000,2731.200,2724.800,73866.000,2721.600,5,0.000,0,0.000,0,0.000,0,0.000,0,2722.200,6,0.000,0,0.000,0,0.000,0,0.000,0,2026-11-20,15:00:00,1,1,,,,,,,,,2701.103,上证50指数期货连续";';
const NF_IM0 = 'var hq_str_nf_IM0="5760.000,5769.800,5535.200,5545.600,288059,1632353117.200,337731.000,5545.600,0.000,6464.600,5289.400,0.000,0.000,5876.800,5877.000,320307.000,5545.000,12,0.000,0,0.000,0,0.000,0,0.000,0,5545.600,8,0.000,0,0.000,0,0.000,0,0.000,0,2026-11-20,15:00:00,1,1,,,,,,,,,5782.231,中证1000指数期货连续";';
const HK_HSCEI = 'var hq_str_rt_hkHSCEI="HSCEI,恒生中国企业指数,7568.190,7690.340,7608.430,7514.150,7554.370,-135.970,-1.770,0.000,0.000,89048740.167,3179671868,0.000,0.000,9585.820,7404.470,2026/11/20,16:08:54,,,,,,";';
const INT_HSI = 'var hq_str_int_hangseng="恒生指数,22410.80,-430.82,-1.89";';
const INT_NKY = 'var hq_str_int_nikkei="日经指数,44946.64,-408.35,-0.90";';
const INT_FTSE = 'var hq_str_int_ftse="伦敦指数,9284.83,70.85,0.77";';
const B_DAX = 'var hq_str_b_DAX="德国DAX指数,24839.0605,-624.75,-2.45,9/26/2025,2025-09-26,2026-11-21";';
const B_CAC = 'var hq_str_b_CAC="法国CAC40指数,7955.5400,-125.20,-1.55,9/26/2025,2025-09-26,2026-11-21";';
const INT_DJI = 'var hq_str_int_dji="道琼斯,46247.29,299.97,0.65";';
const INT_NDX = 'var hq_str_int_nasdaq="纳斯达克,22484.07,99.37,0.44";';
const INT_SPX = 'var hq_str_int_sp500="标普指数,6643.70,38.98,0.59";';

const SAMPLE = [
  HK_HSI, HK_00700, US_DJI, US_AAPL, HF_GC, HF_XAU, NF_AU0, NF_IF0,
  HF_A50, HF_HSI, HF_YM, HF_NK, NF_IC0, NF_IH0, NF_IM0,
  HK_HSCEI, INT_HSI, INT_NKY, INT_FTSE, B_DAX, B_CAC, INT_DJI, INT_NDX, INT_SPX,
].join('\n');

/** 可转债 JSON（截断但字段完整）。 */
const CONVERTIBLE = {
  symbol: 'sh111012',
  code: '111012',
  name: '福新转债',
  trade: '736.697',
  pricechange: 16.922,
  changepercent: 2.351,
  buy: '735.960',
  sell: '736.000',
  settlement: '719.775',
  open: '726.000',
  high: '794.766',
  low: '723.000',
  volume: 12465540,
  amount: 9428647043,
  ticktime: '15:00:00',
};

/** 场内 ETF 列表行（2026-11-29 实测的字段与类型）。 */
const ETF = {
  symbol: 'sh511360',
  code: '511360',
  name: '短融ETF海富通',
  trade: '114.184',
  pricechange: -0.022,
  changepercent: -0.019,
  open: '114.213',
  high: '114.214',
  low: '114.177',
  volume: 587067683,
  amount: 67043964360,
  ticktime: '15:34:59',
};

function port(handler: (url: string, init?: unknown) => { status?: number; body: unknown }): {
  port: EgressPort;
  calls: Array<{ url: string; init?: unknown }>;
  /** 出站函数本身:dataset 的构造入参 (some dataset 走 `{ fetch }` 而不是 port)。 */
  fetchJson: EgressPort['fetchJson'];
} {
  const calls: Array<{ url: string; init?: unknown }> = [];
  const fetchJson: EgressPort['fetchJson'] = async (url, init) => {
    calls.push(init === undefined ? { url } : { url, init });
    const { status = 200, body } = handler(url, init);
    return { status, body };
  };
  return { calls, fetchJson, port: { fetchJson } };
}

function readContext(egress: EgressPort, params: Record<string, unknown> = {}) {
  return { params, port: egress, signal: new AbortController().signal };
}

describe('parseSinaQuote', () => {
  const rows = parseAssignments(SAMPLE);

  it('认得上游带 $ 的美股代码', () => {
    expect([...rows.keys()]).toContain('gb_$dji');
  });

  it('港股指数：开/昨收/高低/最新 + 上游涨跌与日期时间', () => {
    expect(parseSinaQuote('hsi', 'rt_hkHSI', rows.get('rt_hkHSI')!)).toEqual({
      id: 'hsi',
      price: 22410.801,
      previousClose: 22841.619,
      open: 22482.39,
      high: 22593.51,
      low: 22307.42,
      change: -430.82,
      changePct: -1.89,
      marketTime: '2026/11/20 16:09:27',
    });
  });

  it('港股个股：同一套列位', () => {
    expect(parseSinaQuote('00700', 'rt_hk00700', rows.get('rt_hk00700')!)).toEqual({
      id: '00700',
      price: 344,
      previousClose: 348.4,
      open: 341,
      high: 349.6,
      low: 339.6,
      change: -4.4,
      changePct: -1.263,
      marketTime: '2026/11/20 16:08:36',
    });
  });

  it('美股指数：昨收在第 25 列，行情时间已是完整时间戳', () => {
    expect(parseSinaQuote('dji', 'gb_$dji', rows.get('gb_$dji')!)).toEqual({
      id: 'dji',
      price: 48917.9883,
      previousClose: 49097.0586,
      open: 49071.8203,
      high: 49594.8984,
      low: 48914.7383,
      change: -179.07,
      changePct: -0.36,
      marketTime: '2026-11-21 00:42:24',
    });
  });

  it('美股个股：列位同上', () => {
    expect(parseSinaQuote('aapl', 'gb_aapl', rows.get('gb_aapl')!)).toEqual({
      id: 'aapl',
      price: 346.27,
      previousClose: 349.21,
      open: 352.865,
      high: 354.34,
      low: 346.26,
      change: -2.94,
      changePct: -0.84,
      marketTime: '2026-11-21 00:42:38',
    });
  });

  it('外盘：价格在第 0 列、昨收在第 7 列，涨跌自己算', () => {
    expect(parseSinaQuote('gc', 'hf_GC', rows.get('hf_GC')!)).toEqual({
      id: 'gc',
      price: 3542.89,
      previousClose: 3685.5,
      open: 3633.8,
      high: 3638.1,
      low: 3514.9,
      change: -142.61,
      changePct: -3.869489,
      marketTime: '2026-11-21 00:42:43',
    });
  });

  it('外盘现货金：同一套列位', () => {
    expect(parseSinaQuote('xau', 'hf_XAU', rows.get('hf_XAU')!)).toEqual({
      id: 'xau',
      price: 3544.96,
      previousClose: 3625.01,
      open: 3628.88,
      high: 3636.63,
      low: 3514.62,
      change: -80.05,
      changePct: -2.20827,
      marketTime: '2026-11-21 00:42:00',
    });
  });

  it('国内商品：开高低/最新/昨结算按上游列位，涨跌自己算', () => {
    expect(parseSinaQuote('au', 'nf_AU0', rows.get('nf_AU0')!)).toEqual({
      id: 'au',
      price: 764.84,
      previousClose: 778.64,
      open: 771,
      high: 773.66,
      low: 760.36,
      change: -13.8,
      changePct: -1.772321,
      marketTime: '2026-11-21',
    });
  });

  it('中金所 nf_ 行（字段 0 是数字）按股指列序解析，昨收取第 14 列', () => {
    const quote = parseSinaQuote('if', 'nf_IF0', rows.get('nf_IF0')!);
    expect(quote).toBeDefined();
    expect(quote?.price).toBe(3869);
    // 最新 3869、昨收 3915.8：参考数据源同日显示 -46.8 / -1.20%。
    expect(quote?.previousClose).toBe(3915.8);
    expect(quote?.change).toBeCloseTo(-46.8, 4);
    expect(quote?.changePct).toBeCloseTo(-1.1952, 3);
    expect(quote?.marketTime).toBe('2026-11-20 15:00:00');
  });

  it('沪深 ETF（sh/sz 前缀）按个股列序解析，日期时间在第 30/31 列', () => {
    const fields = new Array(32).fill('');
    fields[0] = '黄金ETF华安';
    fields[1] = '7.324';
    fields[2] = '7.612';
    fields[3] = '7.282';
    fields[4] = '7.339';
    fields[5] = '7.183';
    fields[30] = '2026-11-20';
    fields[31] = '15:00:00';
    const quote = parseSinaQuote('518880', 'sh518880', fields);
    expect(quote?.price).toBe(7.282);
    expect(quote?.previousClose).toBe(7.612);
    expect(quote?.change).toBeCloseTo(-0.33, 4);
    expect(quote?.marketTime).toBe('2026-11-20 15:00:00');
  });

  it('指数 int_ / b_ 行按「价格 / 涨跌 / 涨跌幅」解析', () => {
    const ftse = parseSinaQuote('ftse', 'int_ftse', ['伦敦指数', '9284.83', '70.85', '0.77']);
    expect(ftse?.price).toBe(9284.83);
    expect(ftse?.previousClose).toBe(9213.98);
    const dax = parseSinaQuote('dax', 'b_DAX', ['德国DAX指数', '24839.0605', '-624.75', '-2.45', '9/26/2025']);
    expect(dax?.price).toBe(24839.0605);
    expect(dax?.changePct).toBe(-2.45);
  });

  it('关键字段缺失/非数时 undefined', () => {
    expect(parseSinaQuote('hsi', 'rt_hkHSI', ['HSI', '恒生指数', '', '', '', '', '', '', '']))
      .toBeUndefined();
    expect(parseSinaQuote('dji', 'gb_$dji', ['道琼斯', '', '', ''])).toBeUndefined();
    expect(parseSinaQuote('gc', 'hf_GC', [])).toBeUndefined();
    expect(parseSinaQuote('au', 'nf_AU0', [])).toBeUndefined();
  });
});

describe('parseQuotesPayload', () => {
  it('按资产表顺序返回，unavailable 为空', () => {
    const assets = [
      { id: 'hsi', symbol: 'rt_hkHSI' },
      { id: '00700', symbol: 'rt_hk00700' },
      { id: 'gc', symbol: 'hf_GC' },
    ];
    const payload = parseQuotesPayload(SAMPLE, assets);
    expect(payload.quotes.map((one) => one.id)).toEqual(['hsi', '00700', 'gc']);
    expect(payload.unavailable).toEqual([]);
  });

  it('坏行只进 unavailable，不影响好行；缺代码也算坏行', () => {
    const body = [
      HK_HSI,
      'var hq_str_rt_hk00700="TENCENT,腾讯控股,341.000";',
      HF_GC,
    ].join('\n');
    const assets = [
      { id: 'hsi', symbol: 'rt_hkHSI' },
      { id: '00700', symbol: 'rt_hk00700' },
      { id: 'gc', symbol: 'hf_GC' },
      { id: 'tsla', symbol: 'gb_tsla' },
    ];
    const payload = parseQuotesPayload(body, assets);
    expect(payload.quotes.map((one) => one.id)).toEqual(['hsi', 'gc']);
    expect(payload.unavailable).toEqual(['00700', 'tsla']);
  });

  it('没有可识别行 / 全部解析失败 / 非文本 → upstream-error', () => {
    expect(() => parseQuotesPayload('<html>blocked</html>', SINA_HK_ASSETS))
      .toThrowError(DatasetError);
    expect(() => parseQuotesPayload('var hq_str_rt_hk00700="TENCENT,腾讯控股,341.000";', [
      { id: '00700', symbol: 'rt_hk00700' },
    ])).toThrowError(DatasetError);
    expect(() => parseQuotesPayload({ quotes: [] }, SINA_HK_ASSETS))
      .toThrowError(DatasetError);
  });
});

describe('convertibles', () => {
  it('limit：缺省 20、显式值原样进 URL', () => {
    expect(convertiblesLimitOf({})).toBe(CONVERTIBLES_DEFAULT_LIMIT);
    expect(convertiblesLimitOf({ limit: 37 })).toBe(37);
    expect(sinaConvertiblesUrl(37)).toBe(
      `${SINA_CONVERTIBLES_URL}?page=1&num=37&sort=amount&asc=0&node=hskzz_z`,
    );
  });

  it('limit 越界/非整数/未知参数 → bad-args', () => {
    for (const params of [{ limit: 0 }, { limit: 101 }, { limit: 1.5 }, { limit: '20' }, { page: 1 }]) {
      expect(() => convertiblesLimitOf(params)).toThrowError(DatasetError);
    }
  });

  it('字段映射：数值字段照上游，ticktime 进 marketTime', () => {
    const payload = parseConvertiblesPayload([CONVERTIBLE]);
    expect(payload.rows).toEqual([{
      code: '111012',
      name: '福新转债',
      price: 736.697,
      change: 16.922,
      changePct: 2.351,
      open: 726,
      high: 794.766,
      low: 723,
      amount: 9428647043,
      volume: 12465540,
      marketTime: '15:00:00',
    }]);
  });

  it('空数组 / 不是数组 → upstream-error', () => {
    expect(() => parseConvertiblesPayload([])).toThrowError(DatasetError);
    expect(() => parseConvertiblesPayload({ rows: [] })).toThrowError(DatasetError);
  });
});

/** 2026-12-01 实抓的一行（截取数值字段）。 */
const ASHARE_ROW = {
  symbol: 'bj920505', code: '920505', name: '九菱科技',
  trade: '28.280', pricechange: 6.52, changepercent: 29.963,
  open: '21.280', high: '28.280', low: '20.940',
  volume: 4414879, amount: 111402715, ticktime: '15:30:00',
};

describe('a-share movers', () => {
  it('一次请求拿涨幅榜，node=hs_a', async () => {
    const egress = port(() => ({ body: [ASHARE_ROW] }));
    const dataset = sinaDatasets({ fetch: egress.fetchJson })
      .find((one) => one.id === SINA_A_SHARE_MOVERS_DATASET)!;
    const payload = await dataset.read({
      params: { limit: 100 }, port: egress.port, signal: new AbortController().signal,
    }) as { rows: Array<Record<string, unknown>> };
    expect(payload.rows).toHaveLength(1);
    expect(egress.calls).toHaveLength(1);
    expect(egress.calls[0]!.url).toContain('asc=0&node=hs_a');
  });

  it('空表 / 结构不符 → upstream-error', async () => {
    const egress = port(() => ({ body: [] }));
    const dataset = sinaDatasets({ fetch: egress.fetchJson })
      .find((one) => one.id === SINA_A_SHARE_MOVERS_DATASET)!;
    await expect(dataset.read({
      params: {}, port: egress.port, signal: new AbortController().signal,
    })).rejects.toBeInstanceOf(DatasetError);
  });
});

describe('dataset', () => {
  it('sinaDatasets() 含五个新 id，顺序与轮询下限固定', () => {
    const datasets = sinaDatasets();
    expect(datasets.map((one) => one.id)).toEqual([
      'sina:global',
      'sina:cross-asset',
      SINA_HK_DATASET,
      SINA_US_DATASET,
      'sina:world-indices',
      SINA_FUTURES_DATASET,
      SINA_METALS_DATASET,
      SINA_CONVERTIBLES_DATASET,
      SINA_ETF_QUOTES_DATASET,
      SINA_A_SHARE_MOVERS_DATASET,
      'sina:index-constituents',
      'sina:option-chain',
      'sina:adjust-factor',
    ]);
    for (const id of [
      SINA_HK_DATASET, SINA_US_DATASET, SINA_FUTURES_DATASET, SINA_METALS_DATASET,
    ]) {
      const one = datasets.find((dataset) => dataset.id === id)!;
      expect(one.minIntervalMs).toBe(10_000);
      expect(one.cacheTtlMs).toBe(10_000);
      expect(one.maxBytes).toBe(64 * 1024);
    }
    for (const id of [SINA_CONVERTIBLES_DATASET, SINA_ETF_QUOTES_DATASET]) {
      const list = datasets.find((one) => one.id === id)!;
      expect(list.minIntervalMs).toBe(30_000);
      expect(list.cacheTtlMs).toBe(30_000);
    }
  });

  it('四个快照各只请求一次、带上游全部代码并带 Referer', async () => {
    const cases: Array<[string, string]> = [
      [SINA_HK_DATASET, 'https://hq.sinajs.cn/list=rt_hkHSI,rt_hkHSCEI,rt_hkHSTECH,rt_hk00700,rt_hk09988,rt_hk03690,rt_hk01810,rt_hk00939,rt_hk02318,rt_hk00388,rt_hk09999,rt_hk09618,rt_hk00981,rt_hk01024,rt_hk09868'],
      [SINA_US_DATASET, 'https://hq.sinajs.cn/list=gb_$dji,gb_ixic,gb_$inx,gb_aapl,gb_msft,gb_nvda,gb_tsla,gb_amzn,gb_googl,gb_meta,gb_pdd,gb_baba,gb_jd,gb_nio,gb_bidu'],
      [SINA_FUTURES_DATASET, sinaQuotesUrl(SINA_FUTURES_ASSETS)],
      [SINA_WORLD_INDICES_DATASET, 'https://hq.sinajs.cn/list=int_hangseng,rt_hkHSCEI,int_nikkei,int_ftse,b_DAX,b_CAC,int_dji,int_nasdaq,int_sp500'],
      [SINA_METALS_DATASET, 'https://hq.sinajs.cn/list=hf_XAU,hf_XAG,hf_GC,hf_SI,nf_AU0,nf_AG0,sh518880,sz161226'],
    ];
    for (const [id, expected] of cases) {
      const { port: egress, calls } = port(() => ({ body: SAMPLE }));
      const dataset = sinaDatasets({ fetch: egress.fetchJson })
        .find((one) => one.id === id)!;
      const payload = await dataset.read(readContext(egress)) as SinaQuotesPayload;
      expect(payload.quotes.length).toBeGreaterThan(0);
      expect(calls).toHaveLength(1);
      expect(calls[0]!.url).toBe(expected);
      expect(calls[0]!.init).toMatchObject({
        headers: { referer: SINA_REFERER },
      });
    }
  });

  it('快照 URL 由资产表拼出（同一份表驱动请求）', () => {
    expect(sinaQuotesUrl(SINA_HK_ASSETS)).toContain('rt_hk00388');
    expect(sinaQuotesUrl(SINA_FUTURES_ASSETS)).toContain('hf_OIL');
    expect(sinaQuotesUrl(SINA_METALS_ASSETS)).toBe(
      'https://hq.sinajs.cn/list=hf_XAU,hf_XAG,hf_GC,hf_SI,nf_AU0,nf_AG0,sh518880,sz161226',
    );
  });

  it('快照带参数 → bad-args；HTTP 失败 / 空文本 → upstream-error', async () => {
    const { port: egress } = port(() => ({ body: SAMPLE }));
    const dataset = sinaDatasets({ fetch: egress.fetchJson })
      .find((one) => one.id === SINA_HK_DATASET)!;
    await expect(dataset.read(readContext(egress, { limit: 1 })))
      .rejects.toMatchObject({ code: 'bad-args' });

    const failed = sinaDatasets({ fetch: port(() => ({ status: 500, body: null })).port.fetchJson })
      .find((one) => one.id === SINA_HK_DATASET)!;
    await expect(failed.read(readContext(port(() => ({ status: 500, body: null })).port)))
      .rejects.toMatchObject({ code: 'upstream-error' });

    const blank = sinaDatasets({ fetch: port(() => ({ body: '' })).port.fetchJson })
      .find((one) => one.id === SINA_US_DATASET)!;
    await expect(blank.read(readContext(port(() => ({ body: '' })).port)))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('可转债：默认请求 num=20、带 Referer，载荷是映射后的行', async () => {
    const { port: egress, calls } = port(() => ({ body: [CONVERTIBLE] }));
    const dataset = sinaDatasets({ fetch: egress.fetchJson })
      .find((one) => one.id === SINA_CONVERTIBLES_DATASET)!;
    const payload = await dataset.read(readContext(egress)) as SinaConvertiblesPayload;
    expect(payload.rows).toHaveLength(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(sinaConvertiblesUrl(20));
    expect(calls[0]!.url).toContain('num=20');
    expect(calls[0]!.url).toContain('node=hskzz_z');
    expect(calls[0]!.init).toMatchObject({
      headers: { referer: SINA_REFERER },
    });
  });

  it('可转债：limit 进 num=，非法 limit 不发出请求', async () => {
    const { port: egress, calls } = port(() => ({ body: [CONVERTIBLE] }));
    const dataset = sinaDatasets({ fetch: egress.fetchJson })
      .find((one) => one.id === SINA_CONVERTIBLES_DATASET)!;

    await dataset.read(readContext(egress, { limit: 37 }));
    expect(calls[0]!.url).toContain('num=37');

    const before = calls.length;
    await expect(dataset.read(readContext(egress, { limit: 101 })))
      .rejects.toMatchObject({ code: 'bad-args' });
    expect(calls).toHaveLength(before);
  });

  it('ETF：与可转债同端点，只换 node；limit 进 num=', async () => {
    expect(sinaEtfQuotesUrl(10, 'amount')).toBe(
      `${SINA_CONVERTIBLES_URL}?page=1&num=10&sort=amount&asc=0&node=etf_hq_fund`,
    );
    expect(sinaEtfQuotesUrl(10, 'losers')).toContain('sort=changepercent&asc=1');

    const { port: egress, calls } = port(() => ({ body: [ETF] }));
    const dataset = sinaDatasets({ fetch: egress.fetchJson })
      .find((one) => one.id === SINA_ETF_QUOTES_DATASET)!;
    const payload = await dataset.read(
      readContext(egress, { limit: 10, sort: 'gainers' }),
    ) as SinaEtfQuotesPayload;
    expect(payload.rows).toHaveLength(1);
    expect(calls[0]!.url).toContain('node=etf_hq_fund');
    expect(calls[0]!.url).toContain('num=10');
    expect(calls[0]!.url).toContain('sort=changepercent&asc=0');
  });

  it('ETF：limit / sort 与可转债同一套校验', () => {
    expect(etfQuotesLimitOf({})).toBe(CONVERTIBLES_DEFAULT_LIMIT);
    expect(() => etfQuotesLimitOf({ limit: 0 })).toThrowError(DatasetError);
    expect(() => etfQuotesLimitOf({ page: 1 })).toThrowError(DatasetError);
    expect(etfQuotesSortOf({ sort: 'gainers' })).toBe('gainers');
    expect(() => etfQuotesSortOf({ sort: 'x' })).toThrowError(DatasetError);
  });

  it('ETF：字段映射与空表', () => {
    const payload = parseEtfQuotesPayload([ETF]);
    expect(payload.rows[0]).toMatchObject({
      code: '511360',
      name: '短融ETF海富通',
      price: 114.184,
      changePct: -0.019,
      amount: 67043964360,
      marketTime: '15:34:59',
    });
    expect(() => parseEtfQuotesPayload([])).toThrowError(DatasetError);
    expect(() => parseEtfQuotesPayload({ rows: [] })).toThrowError(DatasetError);
  });

  it('可转债：空列表 / HTTP 失败 → upstream-error', async () => {
    const empty = sinaDatasets({ fetch: port(() => ({ body: [] })).port.fetchJson })
      .find((one) => one.id === SINA_CONVERTIBLES_DATASET)!;
    await expect(empty.read(readContext(port(() => ({ body: [] })).port)))
      .rejects.toMatchObject({ code: 'upstream-error' });

    const failed = sinaDatasets({ fetch: port(() => ({ status: 503, body: null })).port.fetchJson })
      .find((one) => one.id === SINA_CONVERTIBLES_DATASET)!;
    await expect(failed.read(readContext(port(() => ({ status: 503, body: null })).port)))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});
