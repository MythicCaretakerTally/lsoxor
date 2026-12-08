// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 新浪 ETF 期权链：月份、合约清单、批量 T 报价与希腊字母。
 */

import { describe, expect, it } from 'vitest';
import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import { assignmentMap, centeredContracts, greeksOf, sinaDatasets } from '../src/host/datasets.ts';
import { SINA_OPTION_CHAIN_DATASET } from '../src/shared/datasets.ts';

function provider(): DatasetProvider {
  const found = sinaDatasets().find((one) => one.id === SINA_OPTION_CHAIN_DATASET);
  if (found === undefined) throw new Error('没有 option-chain');
  return found;
}

/** 一行 `CON_OP_` 报价：43 字段，按索引覆盖。 */
function quoteFields(name: string, strike: number): string {
  const fields = Array.from({ length: 43 }, () => '0');
  fields[2] = '0.1901';
  fields[5] = '1006';
  fields[6] = '-18.20';
  fields[7] = strike.toFixed(4);
  fields[37] = name;
  fields[41] = '220';
  return fields.join(',');
}

/** 一行 `CON_SO_` 希腊字母：0 名称、1–3 空串、4 量、5–8 希腊字母、9 IV、13 行权价。 */
function greeksFields(strike: number, iv: number, delta = 0.5): string {
  return ['SO', '', '', '', '1006', String(delta), '1.4', '-0.1', '0.08', String(iv),
    '0.13', '0.03', 'CODE', strike.toFixed(4), '0.19', '0.18', 'M'].join(',');
}

/** 行权价 2.55–2.95（9 档）；认购 11–19、认沽 21–29。 */
const STRIKES = [2.55, 2.60, 2.65, 2.70, 2.75, 2.80, 2.85, 2.90, 2.95];

function fakePort(options: { readonly ivStrikeShift?: number } = {}): EgressPort {
  const shift = options.ivStrikeShift ?? 0;
  return {
    async fetchJson(url: string) {
      if (url.includes('getStockName')) {
        return { status: 200, body: { result: { data: { contractMonth: ['2026-11', '2026-12'] } } } };
      }
      if (url.includes('OP_UP_') || url.includes('OP_DOWN_')) {
        // 合约代码带月份，才能让「一次取全部月份」的用例拿到两组不同的代码。
        const yymm = /OP_(?:UP|DOWN)_510050(\d{4})/u.exec(url)?.[1] ?? '2611';
        const calls = STRIKES.map((_, at) => `CON_OP_${yymm}${11 + at}`).join(',');
        const puts = STRIKES.map((_, at) => `CON_OP_${yymm}${21 + at}`).join(',');
        const text = `var hq_str_OP_UP_510050${yymm}="${calls},";${String.fromCharCode(10)}`
          + `var hq_str_OP_DOWN_510050${yymm}="${puts},";`;
        return { status: 200, body: undefined, bytes: new TextEncoder().encode(text) };
      }
      if (url.includes('CON_OP_')) {
        const codes = [...url.matchAll(/CON_OP_(\d+)/g)].map((one) => one[1]!);
        const vars = codes.map((code) => {
          const at = Number(code) % 10;
          const strike = STRIKES[at] ?? 0;
          const name = Number(code.slice(-2)) < 20 ? `CALL-${String(strike)}` : `PUT-${String(strike)}`;
          return `var hq_str_CON_OP_${code}="${quoteFields(name, strike)}";`;
        });
        return { status: 200, body: undefined, bytes: new TextEncoder().encode(vars.join(String.fromCharCode(10))) };
      }
      if (url.includes('CON_SO_')) {
        const codes = [...url.matchAll(/CON_SO_(\d+)/g)].map((one) => one[1]!);
        const vars = codes.map((code) => {
          const at = Number(code) % 10;
          const strike = (STRIKES[at] ?? 0) + shift;
          return `var hq_str_CON_SO_${code}="${greeksFields(strike, 0.1067)}";`;
        });
        return { status: 200, body: undefined, bytes: new TextEncoder().encode(vars.join(String.fromCharCode(10))) };
      }
      throw new Error(`没有预料到的请求：${url}`);
    },
  };
}

function read(params: Record<string, unknown>, port: EgressPort = fakePort()): Promise<unknown> {
  const ctx: DatasetReadContext = { params, port, signal: new AbortController().signal };
  return provider().read(ctx);
}

interface Chain {
  readonly underlying: string;
  readonly month: string;
  readonly months: readonly string[];
  readonly rows: ReadonlyArray<{
    code: string; type: string; name: string; strike: number; month: string;
    delta?: number; gamma?: number; theta?: number; vega?: number; ivPct?: number;
  }>;
}

describe('sina:option-chain', () => {
  it('近月每侧 5 档，取中位行权价附近（不是清单一头）', async () => {
    const payload = await read({ underlying: '510050' }) as Chain;
    expect(payload).toMatchObject({ underlying: '510050', month: '2026-11' });
    expect(payload.rows).toHaveLength(10);
    const calls = payload.rows.filter((one) => one.type === 'call').map((one) => one.strike);
    expect(calls).toEqual([2.65, 2.70, 2.75, 2.80, 2.85]);
    expect(payload.rows.filter((one) => one.type === 'put')).toHaveLength(5);
  });

  it('希腊字母与 IV 挂在同一行（IV 折成百分数）', async () => {
    const payload = await read({ underlying: '510050' }) as Chain;
    expect(payload.rows[0]).toMatchObject({
      delta: 0.5, gamma: 1.4, theta: -0.1, vega: 0.08, ivPct: 10.67,
    });
  });

  it('count 控制每侧档数；越界是 bad-args', async () => {
    const narrow = await read({ underlying: '510050', count: 3 }) as Chain;
    expect(narrow.rows).toHaveLength(6);
    expect(narrow.rows[0]?.strike).toBe(2.70);
    await expect(read({ underlying: '510050', count: 0 })).rejects.toMatchObject({ code: 'bad-args' });
    await expect(read({ underlying: '510050', count: 11 })).rejects.toMatchObject({ code: 'bad-args' });
    await expect(read({ underlying: '510050', count: 2.5 })).rejects.toMatchObject({ code: 'bad-args' });
  });

  it('希腊字母的行权价对不上时整组不返回（不贴别人的 Delta）', async () => {
    const payload = await read({ underlying: '510050' }, fakePort({ ivStrikeShift: 0.05 })) as Chain;
    expect(payload.rows).toHaveLength(10);
    expect(payload.rows.every((one) => one.delta === undefined && one.ivPct === undefined)).toBe(true);
  });

  it('不支持的标的是 bad-args', async () => {
    await expect(read({ underlying: '000001' })).rejects.toMatchObject({ code: 'bad-args' });
  });

  it('month 点名一个月份；每行带 month', async () => {
    const payload = await read({ underlying: '510050', month: '2026-12' }) as Chain;
    expect(payload).toMatchObject({ month: '2026-12', months: ['2026-12'] });
    expect(payload.rows).toHaveLength(10);
    expect(payload.rows.every((one) => one.month === '2026-12')).toBe(true);
  });

  it('month=all 一次取全部月份，每行标明所属月份', async () => {
    const payload = await read({ underlying: '510050', month: 'all' }) as Chain;
    expect(payload.months).toEqual(['2026-11', '2026-12']);
    expect(payload.rows).toHaveLength(20);
    expect(payload.rows.filter((one) => one.month === '2026-11')).toHaveLength(10);
    expect(payload.rows.filter((one) => one.month === '2026-12')).toHaveLength(10);
    // 代码跨月份不重复，表格按 code 做 key 才成立
    expect(new Set(payload.rows.map((one) => one.code)).size).toBe(20);
  });

  it('month 写法不对是 bad-args，上游没有的月份是 not-covered', async () => {
    await expect(read({ underlying: '510050', month: '2026/12' })).rejects.toMatchObject({ code: 'bad-args' });
    await expect(read({ underlying: '510050', month: '2027-06' })).rejects.toMatchObject({ code: 'not-covered' });
  });
});

describe('assignmentMap / greeksOf', () => {
  it('一份响应里多个 var 都解析，空 body 落成空数组', () => {
    const map = assignmentMap('var hq_str_A="1,2";' + String.fromCharCode(10) + 'var hq_str_B="";');
    expect(map.get('A')).toEqual(['1', '2']);
    expect(map.get('B')).toEqual([]);
  });

  it('字段不足 14 个时不给希腊字母', () => {
    expect(greeksOf(['SO', '', '', '', '1006'])).toEqual({});
  });
});

describe('centeredContracts', () => {
  it('行权价升序输出，两侧各自居中', () => {
    const rows = [1, 2, 3, 4, 5].flatMap((step) => [
      { code: `CON_OP_${String(step)}`, name: 'c', month: '2026-11', type: 'call' as const, strike: step },
      { code: `CON_OP_1${String(step)}`, name: 'p', month: '2026-11', type: 'put' as const, strike: step },
    ]);
    const picked = centeredContracts(rows, 3);
    expect(picked.map((one) => `${one.type}:${String(one.strike)}`))
      .toEqual(['call:2', 'call:3', 'call:4', 'put:2', 'put:3', 'put:4']);
  });
});
