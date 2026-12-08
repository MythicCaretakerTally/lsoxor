// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `lixinger:tracking-fund` 的载荷契约。
 *
 * 这一层不碰网络：`EgressPort.fetchJson` 是替身，上游 JSON 由用例注入。
 * 最贵的错误是**把「上游没有」当成故障**（空表要能画「暂无」）、**把 429 当成普通失败**
 * （会污染错误态且丢掉限速语义），以及**把普通指数基金当 ETF**（点开就是「标的不存在」）。
 *
 * @module tests/datasets
 */

import { describe, expect, it } from 'vitest';
import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import { lixingerDatasetProviders } from '../src/host/datasets.ts';
import type { CredentialSeamLike } from '../src/host/auth.ts';
import { TRACKING_FUND_DATASET } from '../src/shared/dataset.ts';

/** 造一个记录请求的替身端口。 */
function fakePort(reply: (url: string) => { status: number; body: unknown }) {
  const calls: Array<{ url: string; init?: { method?: string; body?: string; headers?: Record<string, string> } }> = [];
  const port = {
    async fetchJson(url: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) {
      calls.push({ url, ...(init === undefined ? {} : { init }) });
      return reply(url);
    },
  } as unknown as EgressPort;
  return { port, calls };
}

/** 取本包的 provider。 */
function providerOf(options: { credentials?: () => CredentialSeamLike | undefined; environment?: () => Record<string, string | undefined> } = {}): DatasetProvider {
  const found = lixingerDatasetProviders(options).find((one) => one.id === TRACKING_FUND_DATASET);
  if (found === undefined) throw new Error('expected the tracking-fund dataset');
  return found;
}

/** 读一次。 */
async function read(
  provider: DatasetProvider,
  params: Record<string, unknown>,
  port: EgressPort,
): Promise<unknown> {
  const ctx: DatasetReadContext = {
    params,
    port,
    signal: new AbortController().signal,
    workspace: '/tmp/workspace',
  };
  return await provider.read(ctx);
}

/** 一个只给固定值的凭据缝。 */
function seamWith(value: string): CredentialSeamLike {
  return { resolve: async () => ({ value }) };
}

describe('lixinger:tracking-fund', () => {
  it('POST token + stockCode；只留 ETF，并按代码前缀推交易所', async () => {
    const { port, calls } = fakePort(() => ({
      status: 200,
      body: {
        code: 1,
        data: [
          { stockCode: '510300', name: '华泰柏瑞沪深300ETF', shortName: '沪深300ETF' },
          { stockCode: '159919', name: '嘉实沪深300ETF', shortName: '沪深300ETF' },
          { stockCode: '005113', name: '平安沪深300指数量化增强', shortName: '平安300增强' },
          { stockCode: '162213', name: '宏利沪深300指数增强', shortName: '宏利300增强' },
        ],
      },
    }));
    const payload = await read(providerOf({ environment: () => ({ LIXINGER_TOKEN: 'test-token' }) }), { index: '000300' }, port);

    expect(calls[0]?.url).toBe('https://open.lixinger.com/api/cn/index/tracking-fund');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(calls[0]?.init?.body ?? '{}')).toEqual({ token: 'test-token', stockCode: '000300' });
    expect(payload).toEqual({
      index: '000300',
      rows: [
        { code: '510300', name: '华泰柏瑞沪深300ETF', shortName: '沪深300ETF', market: 'sh' },
        { code: '159919', name: '嘉实沪深300ETF', shortName: '沪深300ETF', market: 'sz' },
      ],
    });
  });

  it('上游给了 exchange 就只认它：jj 的联接基金、sh/sz 的 LOF 指数基金都不算 ETF', async () => {
    const { port } = fakePort(() => ({
      status: 200,
      body: {
        code: 1,
        data: [
          { stockCode: '510300', name: '华泰柏瑞沪深300ETF', shortName: '沪深300ETF', exchange: 'sh' },
          { stockCode: '159919', name: '嘉实沪深300ETF', shortName: '沪深300ETF', exchange: 'sz' },
          // 联接基金：名字里有 ETF，但 exchange 是 jj（场外），没有场内价格。
          { stockCode: '160724', name: '嘉实沪深300ETF联接(LOF)C', shortName: '嘉实300联接C', exchange: 'jj' },
          { stockCode: '110020', name: '易方达沪深300ETF联接A', shortName: '易方达300联接A', exchange: 'jj' },
          // 挂在交易所的普通指数基金/LOF：能交易，但不是 ETF。
          { stockCode: '161811', name: '银华沪深300指数A', shortName: '银华300A', exchange: 'sz' },
          // 联接基金（可上市）：名字里有 ETF，但它是场外复制品，场内名单里没有它。
          { stockCode: '160615', name: '鹏华沪深300ETF联接(LOF)A', shortName: '鹏华300联接A', exchange: 'sz' },
          { stockCode: '501043', name: '汇添富沪深300指数（LOF）A', shortName: '汇添富300A', exchange: 'sh' },
          // 不认识的 exchange：不退回前缀猜。
          { stockCode: '159999', name: '某跨境ETF', shortName: '跨境ETF', exchange: 'hk' },
        ],
      },
    }));
    const payload = await read(providerOf({ environment: () => ({ LIXINGER_TOKEN: 't' }) }), { index: '000300' }, port);
    expect(payload).toEqual({
      index: '000300',
      rows: [
        { code: '510300', name: '华泰柏瑞沪深300ETF', shortName: '沪深300ETF', market: 'sh' },
        { code: '159919', name: '嘉实沪深300ETF', shortName: '沪深300ETF', market: 'sz' },
      ],
    });
  });

  it('凭据域优先于启动环境', async () => {
    const { port, calls } = fakePort(() => ({ status: 200, body: { code: 1, data: [] } }));
    await read(
      providerOf({
        credentials: () => seamWith('stored-token'),
        environment: () => ({ LIXINGER_TOKEN: 'env-token' }),
      }),
      { index: '000300' },
      port,
    );
    expect(JSON.parse(calls[0]?.init?.body ?? '{}')).toEqual({ token: 'stored-token', stockCode: '000300' });
  });

  it('空 data 是合法空表，不是错误', async () => {
    const { port } = fakePort(() => ({ status: 200, body: { code: 1, data: [] } }));
    const payload = await read(providerOf({ environment: () => ({ LIXINGER_TOKEN: 't' }) }), { index: '000688' }, port);
    expect(payload).toEqual({ index: '000688', rows: [] });
  });

  it('缺 Token 是 unconfigured；坏参数是 bad-args', async () => {
    const { port } = fakePort(() => ({ status: 200, body: { code: 1, data: [] } }));
    await expect(read(providerOf({ environment: () => ({}) }), { index: '000300' }, port))
      .rejects.toMatchObject({ code: 'unconfigured' });
    await expect(read(providerOf({ environment: () => ({ LIXINGER_TOKEN: 't' }) }), { index: 'abc' }, port))
      .rejects.toMatchObject({ code: 'bad-args' });
  });

  it('429 是 rate-limited，不是 upstream-error', async () => {
    const { port } = fakePort(() => ({ status: 429, body: {} }));
    await expect(read(providerOf({ environment: () => ({ LIXINGER_TOKEN: 't' }) }), { index: '000300' }, port))
      .rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('上游 code != 1 折成 upstream-error，且错误里不回显 Token', async () => {
    const { port } = fakePort(() => ({
      status: 200,
      body: { code: 0, error: { message: 'token is invalid' } },
    }));
    const failure = await read(
      providerOf({ environment: () => ({ LIXINGER_TOKEN: 'super-secret-token' }) }),
      { index: '000300' },
      port,
    ).catch((error: unknown) => error as Error);
    expect(failure).toMatchObject({ code: 'upstream-error' });
    expect(String((failure as Error).message)).toContain('token is invalid');
    expect(String((failure as Error).message)).not.toContain('super-secret-token');
  });
});
