import { describe, expect, it } from 'vitest';
import type { DatasetReadContext } from 'dsh-invest';
import { tushareDatasets } from '../src/host/datasets.ts';
import { classifyTushareError, TushareError } from '../src/host/errors.ts';
import { createTushareClient } from '../src/host/http.ts';
import {
  BLOCK_TRADE_DATASET,
  CYQ_DATASET,
  DAILY_BASIC_DATASET,
  DIVIDEND_DATASET,
  FINANCIALS_DATASET,
  FINA_INDICATOR_DATASET,
  HOLDER_NUMBER_DATASET,
  HOLDER_TRADE_DATASET,
  INDEX_VALUATION_DATASET,
  LIMIT_LIST_DATASET,
  MARGIN_DATASET,
  MARGIN_DETAIL_DATASET,
  MONEYFLOW_DATASET,
  SHARE_FLOAT_DATASET,
  STK_LIMIT_DATASET,
  SUSPEND_DATASET,
  TOP_INST_DATASET,
  TOP_LIST_DATASET,
  TRADE_CALENDAR_DATASET,
} from '../src/shared/dataset.ts';
import { emptyEnvelope, okEnvelope, routedPort, type RecordedPort } from './helpers.ts';

/** 造一套 dataset（同一个假上游 + 固定 token）。 */
function datasetsOf(port: RecordedPort, extra: { now?: () => number } = {}) {
  return tushareDatasets({
    client: createTushareClient({}),
    environment: () => ({ TUSHARE_TOKEN: 'test-token-not-real' }),
    ...extra,
  });
}

/**
 * 读一份 dataset。
 * @param port - 假上游。
 * @param id - dataset id。
 * @param params - 参数。
 * @returns 载荷。
 */
async function read(
  port: RecordedPort,
  id: string,
  params: Record<string, unknown>,
  extra: { now?: () => number } = {},
): Promise<unknown> {
  const provider = datasetsOf(port, extra).find((one) => one.id === id);
  if (provider === undefined) throw new Error(`没有 dataset ${id}`);
  const ctx: DatasetReadContext = {
    params,
    port,
    signal: new AbortController().signal,
  };
  return await provider.read(ctx);
}

describe('tushare datasets：身份与参数', () => {
  it('tushareDatasets 给出十九个 dataset（涨跌家数在 index.ts 里另注册）', () => {
    const port = routedPort({});
    const ids = datasetsOf(port).map((one) => one.id);
    expect(ids).toEqual([
      DAILY_BASIC_DATASET,
      FINANCIALS_DATASET,
      FINA_INDICATOR_DATASET,
      MONEYFLOW_DATASET,
      TOP_LIST_DATASET,
      HOLDER_NUMBER_DATASET,
      DIVIDEND_DATASET,
      MARGIN_DATASET,
      MARGIN_DETAIL_DATASET,
      LIMIT_LIST_DATASET,
      STK_LIMIT_DATASET,
      SHARE_FLOAT_DATASET,
      BLOCK_TRADE_DATASET,
      HOLDER_TRADE_DATASET,
      SUSPEND_DATASET,
      TRADE_CALENDAR_DATASET,
      TOP_INST_DATASET,
      CYQ_DATASET,
      INDEX_VALUATION_DATASET,
    ]);
    for (const id of ids) expect(id).toMatch(/^tushare:[a-z0-9-]+$/);
  });

  it('每份都有标题、说明与参数表（agent 靠它填参）', () => {
    const port = routedPort({});
    for (const provider of datasetsOf(port)) {
      expect(provider.title.zh).not.toBe('');
      expect(provider.title.en).not.toBe('');
      expect(provider.description?.zh).not.toBe('');
      expect(provider.params).toBeDefined();
    }
  });

  it('daily-basic 需要 ticker 或 tradeDate 之一', async () => {
    const port = routedPort({});
    const error = await read(port, DAILY_BASIC_DATASET, {}).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TushareError);
    expect((error as TushareError).message).toContain('ticker 或 tradeDate');
    expect(port.calls).toHaveLength(0);
  });

  it('非 A 股代码被拒绝，并说清该写什么', async () => {
    const port = routedPort({});
    const error = await read(port, FINA_INDICATOR_DATASET, { ticker: '510050' }).catch((caught: unknown) => caught);
    expect((error as TushareError).message).toContain('6 位 A 股代码');
  });

  it('日期接受 YYYY-MM-DD 与 YYYYMMDD，统一成上游写法', async () => {
    const port = routedPort({ daily_basic: okEnvelope(['ts_code'], [['000001.SZ']]) });
    await read(port, DAILY_BASIC_DATASET, { tsCode: '000001.SZ', startDate: '2026-01-05', endDate: '20260120' });
    expect(port.calls[0]!.params).toMatchObject({ ts_code: '000001.SZ', start_date: '20260105', end_date: '20260120' });
  });

  it('坏日期与超大 limit 都是 bad-args', async () => {
    const port = routedPort({});
    await expect(read(port, DAILY_BASIC_DATASET, { tsCode: '000001.SZ', startDate: '2026/01/05' }))
      .rejects.toBeInstanceOf(TushareError);
    await expect(read(port, DAILY_BASIC_DATASET, { tsCode: '000001.SZ', limit: 99999 }))
      .rejects.toBeInstanceOf(TushareError);
  });
});

describe('tushare datasets：载荷', () => {
  it('回显接口名、列序与行对象（ticker 是裸码）', async () => {
    const port = routedPort({
      daily_basic: okEnvelope(['ts_code', 'trade_date', 'pe'], [['600519.SH', '20261020', 22.5]]),
    });
    const payload = await read(port, DAILY_BASIC_DATASET, { ticker: '600519' }) as {
      api: string; ticker?: string; fields: string[]; rows: Record<string, unknown>[];
    };
    expect(payload).toEqual({
      api: 'daily_basic',
      ticker: '600519',
      fields: ['ts_code', 'trade_date', 'pe'],
      rows: [{ ts_code: '600519.SH', trade_date: '20261020', pe: 22.5 }],
    });
  });

  it('空表原样返回（没有记录不是故障）', async () => {
    const port = routedPort({ dividend: { status: 200, body: { code: 0, msg: '', data: null } } });
    const payload = await read(port, DIVIDEND_DATASET, { ticker: '600519' }) as { rows: unknown[] };
    expect(payload.rows).toEqual([]);
  });

  it('limit 只在本地切，不发明上游参数', async () => {
    const port = routedPort({
      dividend: okEnvelope(['ts_code', 'end_date'], [
        ['600519.SH', '20251231'],
        ['600519.SH', '20241231'],
        ['600519.SH', '20231231'],
      ]),
    });
    const payload = await read(port, DIVIDEND_DATASET, { ticker: '600519', limit: 2 }) as { rows: unknown[] };
    expect(payload.rows).toHaveLength(2);
    // 上游参数里没有 limit（TuShare 的输入参数表里没有这个键）。
    expect(port.calls[0]!.params['limit']).toBeUndefined();
  });

  it('财务三表按 statement 换接口名', async () => {
    const port = routedPort({
      income: okEnvelope(['ts_code'], [['600519.SH']]),
      balancesheet: okEnvelope(['ts_code'], [['600519.SH']]),
      cashflow: okEnvelope(['ts_code'], [['600519.SH']]),
    });
    await read(port, FINANCIALS_DATASET, { ticker: '600519', statement: 'income' });
    await read(port, FINANCIALS_DATASET, { ticker: '600519', statement: 'balancesheet' });
    const payload = await read(port, FINANCIALS_DATASET, { ticker: '600519', statement: 'cashflow' }) as { api: string };
    expect(payload.api).toBe('cashflow');
    expect(port.calls.map((call) => call.api)).toEqual(['income', 'balancesheet', 'cashflow']);
  });

  it('未知 statement 是 bad-args', async () => {
    const port = routedPort({});
    await expect(read(port, FINANCIALS_DATASET, { ticker: '600519', statement: 'equity' }))
      .rejects.toBeInstanceOf(TushareError);
  });

  it('龙虎榜给 tradeDate 时只打一次上游', async () => {
    const port = routedPort({ top_list: okEnvelope(['trade_date'], [['20261020']]) });
    const payload = await read(port, TOP_LIST_DATASET, { tradeDate: '2026-10-20' }) as { rows: unknown[] };
    expect(payload.rows).toHaveLength(1);
    expect(port.calls[0]!.params['trade_date']).toBe('20261020');
  });

  it('长假后仍能回退到节前最后一个交易日', async () => {
    const port = routedPort({
      top_list: (call) => call.params['trade_date'] === '20261009'
        ? okEnvelope(['trade_date'], [['20261009']])
        : { status: 200, body: { code: 0, msg: '', data: null } },
    });
    const payload = await read(port, TOP_LIST_DATASET, {}, {
      now: () => Date.UTC(2026, 9, 20, 4),
    }) as { rows: unknown[] };
    expect(payload.rows).toHaveLength(1);
    expect(port.calls).toHaveLength(12);
  });

  it('龙虎榜缺省取最近一个交易日：今天的表为空就回退', async () => {
    const port = routedPort({
      top_list: (call) => call.params['trade_date'] === '20261020'
        ? okEnvelope(['trade_date'], [['20261020']])
        : { status: 200, body: { code: 0, msg: '', data: null } },
    });
    const payload = await read(port, TOP_LIST_DATASET, {}, {
      now: () => Date.UTC(2026, 9, 22, 4),
    }) as { rows: unknown[] };
    expect(payload.rows).toHaveLength(1);
    expect(port.calls.map((call) => call.params['trade_date']))
      .toEqual(['20261022', '20261021', '20261020']);
  });

  it('限流在 dataset 上也折成 rate-limited', async () => {
    const port = routedPort({ moneyflow: { status: 200, body: { code: 0, msg: '', data: null } } });
    const provider = datasetsOf(port).find((one) => one.id === MONEYFLOW_DATASET)!;
    const ctx: DatasetReadContext = { params: { ticker: '600519' }, port, signal: new AbortController().signal };
    await provider.read(ctx);
    const limited = new TushareError('rate-limited', '每分钟');
    expect(provider.classifyError?.(limited)).toBe('rate-limited');
    // 权限/网络这类不改变状态码，让核心按 upstream-error 处理。
    expect(provider.classifyError?.(new TushareError('upstream-error', '缺权限'))).toBeUndefined();
  });

  it('缺 Token 时不发请求，且是可操作的错误', async () => {
    const port = routedPort({});
    const provider = tushareDatasets({ environment: () => ({}) }).find((one) => one.id === HOLDER_NUMBER_DATASET)!;
    const ctx: DatasetReadContext = { params: { ticker: '600519' }, port, signal: new AbortController().signal };
    const error = await provider.read(ctx).catch((caught: unknown) => caught);
    expect((error as TushareError).message).toContain('TUSHARE_TOKEN');
    expect(port.calls).toHaveLength(0);
  });

  it('分类器不会把 bad-args 说成 not-covered', async () => {
    const port = routedPort({});
    const provider = datasetsOf(port).find((one) => one.id === HOLDER_NUMBER_DATASET)!;
    const error = new TushareError('bad-args', '缺 ticker');
    // dataset 的闭集里没有 bad-args，交给核心按 upstream-error 报；
    // 不存在「悄悄说成没有这份数据」的路径。
    expect(provider.classifyError?.(error)).toBeUndefined();
    expect(classifyTushareError(error)).toBe('not-covered');
  });
});

describe('tushare index-valuation', () => {
  it('index_dailybasic 归一成 market/index/peTtm/pb/总市值（total_mv 本来就是元）', async () => {
    const port = routedPort({
      index_dailybasic: okEnvelope(
        ['ts_code', 'trade_date', 'pe_ttm', 'pb', 'total_mv'],
        [
          ['000300.SH', '20261119', 12.0, 1.3, 5_000_000_000_000],
          ['000300.SH', '20261120', 12.5, 1.4, 5_100_000_000_000],
        ],
      ),
    });
    const payload = await read(port, INDEX_VALUATION_DATASET, { index: '000300' }) as {
      market: string; index: string; asOf?: string; peTtm?: number; pb?: number; marketCap?: number;
    };
    expect(payload).toEqual({
      market: 'cn',
      index: '000300',
      asOf: '2026-11-20',
      peTtm: 12.5,
      pb: 1.4,
      // 上游的 total_mv 是元：再乘 10000 会让市值大四个数量级。
      marketCap: 5_100_000_000_000,
    });
    expect(port.calls[0]?.api).toBe('index_dailybasic');
    // 指数代码的交易所归属走枚举表，不按首位猜。
    expect(port.calls[0]?.params['ts_code']).toBe('000300.SH');
    expect(port.calls[0]?.params['start_date']).toMatch(/^\d{8}$/u);
    expect(port.calls[0]?.params['end_date']).toMatch(/^\d{8}$/u);
  });

  it('只认文档枚举的指数：未知代码与空表都是 not-covered（场景要能换源）', async () => {
    const port = routedPort({ index_dailybasic: emptyEnvelope() });
    const unknown = await read(port, INDEX_VALUATION_DATASET, { index: '899050' }).catch((caught: unknown) => caught);
    expect(unknown).toBeInstanceOf(TushareError);
    expect((unknown as TushareError).code).toBe('not-covered');
    expect(port.calls).toHaveLength(0);

    const empty = await read(port, INDEX_VALUATION_DATASET, { index: '399006' }).catch((caught: unknown) => caught);
    expect(empty).toBeInstanceOf(TushareError);
    expect((empty as TushareError).code).toBe('not-covered');
    expect(port.calls).toHaveLength(1);
  });

  it('深市的宽基指数拼成 399xxx.SZ', async () => {
    const port = routedPort({
      index_dailybasic: okEnvelope(['ts_code', 'trade_date', 'pe_ttm'], [['399006.SZ', '20261120', 40.2]]),
    });
    await read(port, INDEX_VALUATION_DATASET, { index: '399006' });
    expect(port.calls[0]?.params['ts_code']).toBe('399006.SZ');
  });
});

describe('tushare datasets：两融与打板', () => {
  it('两融汇总把交易所折成 exchange_id，并把它带进「最近一个交易日」的回退', async () => {
    const port = routedPort({
      margin: (call) => call.params['trade_date'] === '20261020'
        ? okEnvelope(['trade_date', 'exchange_id', 'rzye'], [['20261020', 'SSE', 531_000_000_000]])
        : emptyEnvelope(),
    });
    const payload = await read(port, MARGIN_DATASET, { exchange: 'sh', limit: 5 }, {
      now: () => Date.UTC(2026, 9, 22, 4),
    }) as { rows: unknown[] };
    expect(payload.rows).toHaveLength(1);
    expect(port.calls.map((call) => [call.params['trade_date'], call.params['exchange_id']]))
      .toEqual([
        ['20261022', 'SSE'],
        ['20261021', 'SSE'],
        ['20261020', 'SSE'],
      ]);
    // limit 只在本地切，不发给上游。
    expect(port.calls.every((call) => call.params['limit'] === undefined)).toBe(true);
  });

  it('两融明细不给 ticker 时按融资余额倒序（与主源同口径）', async () => {
    const port = routedPort({
      margin_detail: okEnvelope(
        ['trade_date', 'ts_code', 'name', 'rzye', 'rzmre', 'rqye'],
        [
          ['20261020', '000001.SZ', '平安银行', 4_000_000_000, 100_000_000, 8_000_000],
          ['20261020', '600519.SH', '贵州茅台', 9_000_000_000, 200_000_000, 12_000_000],
          ['20261020', '300750.SZ', '宁德时代', 6_000_000_000, 300_000_000, 5_000_000],
        ],
      ),
    });
    const payload = await read(port, MARGIN_DETAIL_DATASET, { tradeDate: '2026-10-20', limit: 2 }) as {
      rows: Array<Record<string, unknown>>;
    };
    expect(payload.rows.map((row) => row['ts_code'])).toEqual(['600519.SH', '300750.SZ']);
    expect(port.calls[0]?.params).toEqual({ trade_date: '20261020' });
  });

  it('两融明细给了 ticker 时保持上游顺序', async () => {
    const port = routedPort({
      margin_detail: okEnvelope(
        ['trade_date', 'ts_code', 'name', 'rzye'],
        [
          ['20261020', '600519.SH', '贵州茅台', 1_000],
          ['20261019', '600519.SH', '贵州茅台', 2_000],
        ],
      ),
    });
    const payload = await read(port, MARGIN_DETAIL_DATASET, { ticker: '600519', limit: 2 }) as {
      rows: Array<Record<string, unknown>>;
    };
    expect(payload.rows.map((row) => row['trade_date'])).toEqual(['20261020', '20261019']);
    expect(port.calls[0]?.params['ts_code']).toBe('600519.SH');
  });

  it('涨停池缺省 U，D/Z 可换，limit_type 跟着回退走', async () => {
    const port = routedPort({
      limit_list_d: (call) => call.params['trade_date'] === '20261020'
        ? okEnvelope(['trade_date', 'ts_code', 'limit'], [['20261020', '600519.SH', call.params['limit_type']]])
        : emptyEnvelope(),
    });
    const up = await read(port, LIMIT_LIST_DATASET, {}, { now: () => Date.UTC(2026, 9, 20, 4) }) as {
      rows: Array<Record<string, unknown>>;
    };
    expect(up.rows[0]?.['limit']).toBe('U');
    expect(port.calls.every((call) => call.params['limit_type'] === 'U')).toBe(true);

    const broken = await read(port, LIMIT_LIST_DATASET, { type: 'Z', tradeDate: '2026-10-20' }) as {
      rows: Array<Record<string, unknown>>;
    };
    expect(broken.rows[0]?.['limit']).toBe('Z');
  });

  it('涨跌停价与停复牌按标的收窄', async () => {
    const port = routedPort({
      stk_limit: okEnvelope(['trade_date', 'ts_code', 'up_limit', 'down_limit'], [['20261020', '600519.SH', 1700, 1400]]),
      suspend_d: okEnvelope(['ts_code', 'trade_date', 'suspend_type'], [['600519.SH', '20261020', 'S']]),
    });
    await read(port, STK_LIMIT_DATASET, { ticker: '600519', startDate: '2026-10-01', endDate: '2026-10-20' });
    expect(port.calls[0]?.params).toEqual({
      ts_code: '600519.SH',
      start_date: '20261001',
      end_date: '20261020',
    });

    await read(port, SUSPEND_DATASET, { ticker: '600519', type: 'S', tradeDate: '2026-10-20' });
    expect(port.calls[1]?.params).toEqual({ ts_code: '600519.SH', suspend_type: 'S', trade_date: '20261020' });
  });
});

describe('tushare datasets：事件与参考表', () => {
  it('解禁与增减持要求至少一个收窄条件，且不发请求', async () => {
    const port = routedPort({});
    for (const id of [SHARE_FLOAT_DATASET, HOLDER_TRADE_DATASET]) {
      const error = await read(port, id, {}).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(TushareError);
      expect((error as TushareError).code).toBe('bad-args');
    }
    expect(port.calls).toHaveLength(0);
  });

  it('解禁按公告日/解禁日收窄，也能只按公告日取全市场', async () => {
    const port = routedPort({
      share_float: okEnvelope(['ts_code', 'ann_date', 'float_date'], [['600519.SH', '20261020', '20271020']]),
    });
    await read(port, SHARE_FLOAT_DATASET, { ticker: '600519', floatDate: '2027-10-20' });
    expect(port.calls[0]?.params).toEqual({ ts_code: '600519.SH', float_date: '20271020' });

    await read(port, SHARE_FLOAT_DATASET, { annDate: '2026-10-20' });
    expect(port.calls[1]?.params).toEqual({ ann_date: '20261020' });
    expect(port.calls[1]?.params['ts_code']).toBeUndefined();
  });

  it('增减持透传交易类型与股东类型', async () => {
    const port = routedPort({
      stk_holdertrade: okEnvelope(['ts_code', 'ann_date', 'in_de'], [['600519.SH', '20261020', 'IN']]),
    });
    await read(port, HOLDER_TRADE_DATASET, {
      ticker: '600519',
      tradeType: 'IN',
      holderType: 'G',
      startDate: '2026-01-01',
    });
    expect(port.calls[0]?.params).toEqual({
      ts_code: '600519.SH',
      trade_type: 'IN',
      holder_type: 'G',
      start_date: '20260101',
    });
  });

  it('大宗交易缺省取最近一个交易日', async () => {
    const port = routedPort({
      block_trade: (call) => call.params['trade_date'] === '20261020'
        ? okEnvelope(['ts_code', 'trade_date', 'amount'], [['600519.SH', '20261020', 2000]])
        : emptyEnvelope(),
    });
    const payload = await read(port, BLOCK_TRADE_DATASET, {}, {
      now: () => Date.UTC(2026, 9, 22, 4),
    }) as { rows: unknown[] };
    expect(payload.rows).toHaveLength(1);
    expect(port.calls.map((call) => call.params['trade_date'])).toEqual(['20261022', '20261021', '20261020']);
  });

  it('交易日历缺省给本自然年，不按行截断', async () => {
    const port = routedPort({
      trade_cal: okEnvelope(
        ['exchange', 'cal_date', 'is_open'],
        Array.from({ length: 365 }, (_, index) => ['SSE', `2026${String(index + 1).padStart(4, '0')}`, '1']),
      ),
    });
    const payload = await read(port, TRADE_CALENDAR_DATASET, {}, {
      now: () => Date.UTC(2026, 9, 22, 4),
    }) as { rows: unknown[] };
    expect(port.calls[0]?.params).toEqual({
      exchange: 'SSE',
      start_date: '20260101',
      end_date: '20261231',
    });
    expect(payload.rows).toHaveLength(365);
  });

  it('交易日历的交易所集合比股票面宽，未知交易所是 bad-args', async () => {
    const port = routedPort({ trade_cal: okEnvelope(['exchange'], [['CFFEX']]) });
    await read(port, TRADE_CALENDAR_DATASET, { exchange: 'cffex', isOpen: true });
    expect(port.calls[0]?.params).toMatchObject({ exchange: 'CFFEX', is_open: '1' });

    const error = await read(port, TRADE_CALENDAR_DATASET, { exchange: 'HKEX' }).catch((caught: unknown) => caught);
    expect((error as TushareError).code).toBe('bad-args');
  });

  it('龙虎榜机构席位缺省取最近一个交易日，`trade_date` 必填由这里补', async () => {
    const port = routedPort({
      top_inst: (call) => call.params['trade_date'] === '20261020'
        ? okEnvelope(['trade_date', 'ts_code', 'exalter'], [['20261020', '600519.SH', '机构专用']])
        : emptyEnvelope(),
    });
    const payload = await read(port, TOP_INST_DATASET, { ticker: '600519' }, {
      now: () => Date.UTC(2026, 9, 22, 4),
    }) as { rows: unknown[] };
    expect(payload.rows).toHaveLength(1);
    expect(port.calls[0]?.params).toEqual({ ts_code: '600519.SH', trade_date: '20261022' });
  });

  it('筹码必须给 ticker', async () => {
    const port = routedPort({
      cyq_perf: okEnvelope(['ts_code', 'trade_date', 'winner_rate'], [['600519.SH', '20261020', 82.1]]),
    });
    const error = await read(port, CYQ_DATASET, {}).catch((caught: unknown) => caught);
    expect((error as TushareError).message).toContain('ticker');
    expect(port.calls).toHaveLength(0);

    await read(port, CYQ_DATASET, { ticker: '600519', startDate: '2026-09-01' });
    expect(port.calls[0]?.params).toEqual({ ts_code: '600519.SH', start_date: '20260901' });
  });
});
