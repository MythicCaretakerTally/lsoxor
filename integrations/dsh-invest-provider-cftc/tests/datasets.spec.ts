// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import {
  DatasetError,
  cotUrl,
  cftcDatasets,
  paramsOf,
  parseCot,
} from '../src/host/datasets.ts';
import type { CotPayload } from '../src/shared/datasets.ts';

/** 真实响应的一角（2026-11-28 抓取，字段名与单位按上游原文）。 */
const LEGACY = [
  {
    market_and_exchange_names: 'CRUDE OIL, LIGHT SWEET - NEW YORK MERCANTILE EXCHANGE',
    report_date_as_yyyy_mm_dd: '2026-11-17T00:00:00.000',
    contract_market_name: 'CRUDE OIL, LIGHT SWEET',
    cftc_contract_market_code: '067651',
    open_interest_all: '123456',
    noncomm_positions_long_all: '200000',
    noncomm_positions_short_all: '100000',
    noncomm_postions_spread_all: '30000',
    change_in_noncomm_long_all: '1000',
    change_in_noncomm_short_all: '-500',
    comm_positions_long_all: '150000',
    comm_positions_short_all: '180000',
    change_in_comm_long_all: '-200',
    change_in_comm_short_all: '300',
    nonrept_positions_long_all: '4000',
    nonrept_positions_short_all: '9000',
  },
  {
    market_and_exchange_names: 'WTI FINANCIAL CRUDE OIL - NEW YORK MERCANTILE EXCHANGE',
    report_date_as_yyyy_mm_dd: '2026-11-17T00:00:00.000',
    contract_market_name: 'WTI FINANCIAL CRUDE OIL',
    cftc_contract_market_code: '06765A',
    open_interest_all: '900000',
    noncomm_positions_long_all: '300000',
    noncomm_positions_short_all: '200000',
    noncomm_postions_spread_all: '50000',
    comm_positions_long_all: '250000',
    comm_positions_short_all: '280000',
    nonrept_positions_long_all: '10000',
    nonrept_positions_short_all: '20000',
  },
  // 上一周：不得与最新一期混在一起。
  {
    market_and_exchange_names: 'CRUDE OIL, LIGHT SWEET - NEW YORK MERCANTILE EXCHANGE',
    report_date_as_yyyy_mm_dd: '2026-11-10T00:00:00.000',
    contract_market_name: 'CRUDE OIL, LIGHT SWEET',
    cftc_contract_market_code: '067651',
    open_interest_all: '120000',
    noncomm_positions_long_all: '190000',
    noncomm_positions_short_all: '110000',
  },
  // 坏行：没有市场名，跳过。
  { report_date_as_yyyy_mm_dd: '2026-11-17T00:00:00.000' },
];

/** 拆解口径的一角：分类列名与 legacy 完全不同。 */
const DISAGGREGATED = [
  {
    market_and_exchange_names: 'GOLD - COMMODITY EXCHANGE INC.',
    report_date_as_yyyy_mm_dd: '2026-11-17T00:00:00.000',
    contract_market_name: 'GOLD',
    cftc_contract_market_code: '088691',
    open_interest_all: '500000',
    prod_merc_positions_long: '100000',
    prod_merc_positions_short: '120000',
    swap_positions_long_all: '50000',
    swap__positions_short_all: '40000',
    swap__positions_spread_all: '10000',
    m_money_positions_long_all: '200000',
    m_money_positions_short_all: '150000',
    m_money_positions_spread: '20000',
    other_rept_positions_long: '30000',
    other_rept_positions_short: '25000',
    other_rept_positions_spread: '5000',
    nonrept_positions_long_all: '8000',
    nonrept_positions_short_all: '12000',
  },
];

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

describe('paramsOf', () => {
  it('缺省 report=legacy / limit=20，市场名大写', () => {
    expect(paramsOf({ market: 'crude oil' })).toEqual({ market: 'CRUDE OIL', report: 'legacy', limit: 20 });
  });

  it('market 缺失 / 含通配符 / 太短 / 非法 report / 非法 date / limit 越界 → bad-args', () => {
    const cases = [
      {},
      { market: 'CRUDE_OIL' },
      { market: '100%' },
      { market: "O'BRIEN" },
      { market: 'C' },
      { market: 'CRUDE OIL', report: 'combined' },
      { market: 'CRUDE OIL', date: '2026-11-17T00:00:00' },
      { market: 'CRUDE OIL', date: '2026-02-30' },
      { market: 'CRUDE OIL', limit: 0 },
      { market: 'CRUDE OIL', limit: 101 },
      { market: 'CRUDE OIL', limit: 1.5 },
    ];
    for (const params of cases) {
      expect(() => paramsOf(params)).toThrow(DatasetError);
    }
  });
});

describe('cotUrl', () => {
  it('按报表选 resource、圈市场、圈列、多取 5 倍行', () => {
    const url = new URL(cotUrl({ market: 'CRUDE OIL', report: 'legacy', limit: 20 }));
    expect(url.pathname).toBe('/resource/6dca-aqww.json');
    expect(url.searchParams.get('$where')).toBe("upper(market_and_exchange_names) like '%CRUDE OIL%'");
    expect(url.searchParams.get('$limit')).toBe('100');
    expect(url.searchParams.get('$order')).toBe('report_date_as_yyyy_mm_dd DESC');
    const select = url.searchParams.get('$select')!.split(',');
    expect(select).toContain('open_interest_all');
    // 上游的拼写错误必须原样带上，否则 `$select` 直接 400。
    expect(select).toContain('noncomm_postions_spread_all');
    expect(select).toContain('change_in_noncomm_short_all');
  });

  it('报表切换改 resource 与分类列', () => {
    const url = new URL(cotUrl({ market: 'GOLD', report: 'disaggregated', limit: 5 }));
    expect(url.pathname).toBe('/resource/72hh-3qpy.json');
    const select = url.searchParams.get('$select')!;
    expect(select).toContain('prod_merc_positions_long');
    expect(select).toContain('swap__positions_short_all');
    expect(select).toContain('m_money_positions_long_all');
    expect(url.searchParams.get('$limit')).toBe('25');
  });

  it('给日期时加等值条件', () => {
    const url = new URL(cotUrl({ market: 'GOLD', report: 'tff', date: '2026-11-17', limit: 20 }));
    expect(url.searchParams.get('$where')).toBe(
      "upper(market_and_exchange_names) like '%GOLD%' AND report_date_as_yyyy_mm_dd = '2026-11-17T00:00:00.000'",
    );
    expect(url.pathname).toBe('/resource/gpe5-46if.json');
  });
});

describe('parseCot', () => {
  it('只保留最新一期，按市场名排序，数值从字符串折成 number', () => {
    const payload = parseCot(LEGACY, 'legacy', 20)!;
    expect(payload.report).toBe('legacy');
    expect(payload.date).toBe('2026-11-17');
    expect(payload.markets.map((one) => one.market)).toEqual([
      'CRUDE OIL, LIGHT SWEET - NEW YORK MERCANTILE EXCHANGE',
      'WTI FINANCIAL CRUDE OIL - NEW YORK MERCANTILE EXCHANGE',
    ]);
    const crude = payload.markets[0]!;
    expect(crude.contract).toBe('CRUDE OIL, LIGHT SWEET');
    expect(crude.code).toBe('067651');
    expect(crude.openInterest).toBe(123456);
    expect(crude.categories).toEqual([
      { category: 'non-commercial', long: 200000, short: 100000, spread: 30000, changeLong: 1000, changeShort: -500 },
      { category: 'commercial', long: 150000, short: 180000, changeLong: -200, changeShort: 300 },
      { category: 'non-reportable', long: 4000, short: 9000 },
    ]);
  });

  it('拆解口径按自己的分类映射', () => {
    const payload = parseCot(DISAGGREGATED, 'disaggregated', 20)!;
    const categories = payload.markets[0]!.categories.map((one) => one.category);
    expect(categories).toEqual([
      'producer-merchant',
      'swap-dealer',
      'managed-money',
      'other-reportable',
      'non-reportable',
    ]);
    expect(payload.markets[0]!.categories[2]).toEqual({
      category: 'managed-money',
      long: 200000,
      short: 150000,
      spread: 20000,
    });
  });

  it('limit 截断按市场名顺序', () => {
    expect(parseCot(LEGACY, 'legacy', 1)!.markets).toHaveLength(1);
  });

  it('空数组是合法空页；全是坏行 / 非数组是结构变化', () => {
    expect(parseCot([], 'legacy', 20)).toEqual({ report: 'legacy', markets: [] });
    expect(parseCot([{ foo: 1 }], 'legacy', 20)).toBeUndefined();
    expect(parseCot({ data: [] }, 'legacy', 20)).toBeUndefined();
    expect(parseCot(null, 'legacy', 20)).toBeUndefined();
  });
});

describe('read', () => {
  const dataset = (handler: (url: string) => { status?: number; body: unknown }) => {
    const { port: egress, calls } = port(handler);
    const cot = cftcDatasets()[0]!;
    return { cot, egress, calls };
  };

  it('200 → 载荷；请求带 UA', async () => {
    const { cot, egress, calls } = dataset(() => ({ body: LEGACY }));
    const payload = await cot.read({ params: { market: 'crude oil' }, port: egress, signal }) as CotPayload;
    expect(payload.markets).toHaveLength(2);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.headers?.['user-agent']).toContain('dsh-invest-provider-cftc');
    expect(new URL(calls[0]!.url).searchParams.get('$where')).toContain('CRUDE OIL');
  });

  it('空结果 + 指定日期时回填日期', async () => {
    const { cot, egress } = dataset(() => ({ body: [] }));
    const payload = await cot.read({ params: { market: 'NG', date: '2026-11-17' }, port: egress, signal }) as CotPayload;
    expect(payload).toEqual({ report: 'legacy', date: '2026-11-17', markets: [] });
  });

  it('429 → rate-limited；5xx / 坏形状 → upstream-error', async () => {
    for (const [status, body, code] of [
      [429, null, 'rate-limited'],
      [500, null, 'upstream-error'],
      [200, { message: 'no' }, 'upstream-error'],
      [200, [{ foo: 1 }], 'upstream-error'],
    ] as const) {
      const { cot, egress } = dataset(() => ({ status, body }));
      await expect(cot.read({ params: { market: 'GOLD' }, port: egress, signal }))
        .rejects.toMatchObject({ code });
    }
  });

  it('出站抛错折成 upstream-error', async () => {
    const cot = cftcDatasets({
      fetch: async () => { throw new Error('ECONNRESET'); },
    })[0]!;
    await expect(cot.read({ params: { market: 'GOLD' }, port: port(() => ({ body: [] })).port, signal }))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});
