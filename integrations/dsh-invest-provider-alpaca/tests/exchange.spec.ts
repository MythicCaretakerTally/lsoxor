import { describe, expect, it } from 'vitest';
import type { ExchangeProbeInput } from 'dsh-invest';
import {
  ALPACA_CAPABILITIES,
  ALPACA_EXECUTOR_IDS,
  CAPABILITY_ACCOUNT,
  createAlpacaExchange,
} from '../src/host/exchange.ts';
import { alpacaCredentialFields } from '../src/host/trading-credentials.ts';

const probeInput = (
  mode: 'live' | 'testnet',
  credentials: Record<string, string>,
  fetch: ExchangeProbeInput['fetch'],
): ExchangeProbeInput => ({
  mode,
  credentials,
  fetch,
  proxy: { enabled: false, url: '' },
  now: () => 1_700_000_000_000,
});

function response(status: number, body: unknown): Awaited<ReturnType<ExchangeProbeInput['fetch']>> {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
    json: async () => body,
  };
}

describe('Alpaca ExchangeAdapter', () => {
  it('声明 live+testnet、账户能力与三个执行器 id（含本地 paper）', () => {
    const adapter = createAlpacaExchange();
    expect(adapter.id).toBe('alpaca');
    expect(adapter.modes).toEqual(['live', 'testnet']);
    expect(adapter.executorIds).toEqual([...ALPACA_EXECUTOR_IDS]);
    expect(adapter.executorIds).toContain('paper:alpaca:stock');
    expect(adapter.executorIds).toContain('testnet:alpaca:stock');
    expect(adapter.executorIds).toContain('live:alpaca:stock');
    expect(adapter.capabilities).toEqual(ALPACA_CAPABILITIES);
    expect(adapter.credentialFields).toEqual(alpacaCredentialFields('live'));
  });

  it('probe 使用与模式匹配的端点并带双 header', async () => {
    const urls: string[] = [];
    const headers: Array<Record<string, string>> = [];
    const fetch: ExchangeProbeInput['fetch'] = async (url, init) => {
      urls.push(url);
      headers.push(init?.headers ?? {});
      return response(200, { status: 'ACTIVE', cash: '100' });
    };
    const adapter = createAlpacaExchange();
    const live = await adapter.probe(probeInput('live', { apiKey: 'k', apiSecret: 's' }, fetch));
    const paper = await adapter.probe(probeInput('testnet', { apiKey: 'pk', apiSecret: 'ps' }, fetch));
    expect(urls).toEqual([
      'https://api.alpaca.markets/v2/account',
      'https://paper-api.alpaca.markets/v2/account',
    ]);
    expect(headers[0]).toMatchObject({ 'APCA-API-KEY-ID': 'k', 'APCA-API-SECRET-KEY': 's' });
    expect(headers[1]).toMatchObject({ 'APCA-API-KEY-ID': 'pk', 'APCA-API-SECRET-KEY': 'ps' });
    expect(live.capabilities[0]).toMatchObject({ id: CAPABILITY_ACCOUNT, available: true, state: 'connected' });
    expect(paper.capabilities[0]).toMatchObject({ id: CAPABILITY_ACCOUNT, available: true, state: 'connected' });
  });

  it('probe 区分未授权、限速、账户受限', async () => {
    const adapter = createAlpacaExchange();
    const unauthorized = await adapter.probe(probeInput('live', { apiKey: 'k', apiSecret: 's' }, async () => response(401, {})));
    expect(unauthorized.capabilities[0]).toMatchObject({ available: false, state: 'unauthorized' });
    const limited = await adapter.probe(probeInput('live', { apiKey: 'k', apiSecret: 's' }, async () => response(429, {})));
    expect(limited.capabilities[0]).toMatchObject({ available: false, state: 'unreachable' });
    const blocked = await adapter.probe(probeInput('live', { apiKey: 'k', apiSecret: 's' }, async () => response(200, {
      status: 'ACTIVE', trading_blocked: true,
    })));
    expect(blocked.capabilities[0]).toMatchObject({ available: true, state: 'read-only' });
  });

  it('缺凭据不发请求，直接 unauthorized', async () => {
    let called = 0;
    const adapter = createAlpacaExchange();
    const result = await adapter.probe(probeInput('live', {}, async () => {
      called += 1;
      return response(200, {});
    }));
    expect(called).toBe(0);
    expect(result.capabilities[0]).toMatchObject({ available: false, state: 'unauthorized' });
  });

  it('网络异常折进 unreachable，不抛穿', async () => {
    const adapter = createAlpacaExchange();
    const result = await adapter.probe(probeInput('live', { apiKey: 'k', apiSecret: 's' }, async () => {
      throw new Error('ECONNREFUSED');
    }));
    expect(result.capabilities[0]).toMatchObject({ available: false, state: 'unreachable' });
  });

  it('cards 只在账户能力可用时派生账户卡，执行器按模式区分', () => {
    const adapter = createAlpacaExchange();
    const capabilities = [{
      id: CAPABILITY_ACCOUNT, label: 'x', kind: 'account' as const, market: 'stock',
      available: true, state: 'connected' as const,
    }];
    const accounts = adapter.cards({
      connectionId: 'conn-1', label: '我的 Alpaca', mode: 'testnet', capabilities,
    }).accounts;
    expect(accounts).toEqual([{
      market: 'stock', label: '我的 Alpaca · Paper', executorId: 'testnet:alpaca:stock', state: 'connected',
    }]);
    expect(adapter.cards({
      connectionId: 'conn-1', label: '我的 Alpaca', mode: 'live', capabilities,
    }).accounts[0]).toMatchObject({ executorId: 'live:alpaca:stock' });
    expect(adapter.cards({
      connectionId: 'conn-1', label: '我的 Alpaca', mode: 'live',
      capabilities: [{ ...capabilities[0]!, available: false }],
    }).accounts).toEqual([]);
    expect(adapter.venue({ id: 'x', connectionId: 'c', exchangeId: 'alpaca' } as never)).toBeUndefined();
  });
});

it('同名连接的 grant 隔离，移除 testnet 不影响 live，已保存账户不借用环境默认值', async () => {
  const records = new Map<string, Readonly<Record<string, string>>>();
  const store = createAlpacaExchange({
    credentialStore: ({ scope, fields, idOf }) => ({
      async read(t) {
        return records.get(scope + '/' + idOf?.(t)) ?? (fields[0]?.env ? { apiKey: fields[0].env } : undefined);
      },
      async write(t, values) { records.set(scope + '/' + idOf?.(t), values); },
      async remove(t) { records.delete(scope + '/' + idOf?.(t)); },
    }),
  }).credentials!;
  const live = { id: 'same', mode: 'live' } as const;
  const testnet = { id: 'same', mode: 'testnet' } as const;
  await store.write(live, { apiKey: 'L' });
  await store.write(testnet, { apiKey: 'T' });
  expect(await store.read({ ...live, id: 'stock', connectionId: 'same' })).toEqual({ apiKey: 'L' });
  expect(await store.read(testnet)).toEqual({ apiKey: 'T' });
  await store.remove(testnet);
  expect(await store.read(testnet)).toBeUndefined();
  expect(await store.read(live)).toEqual({ apiKey: 'L' });
  expect(await store.read({ id: 'probe-testnet', mode: 'testnet' })).toEqual({ apiKey: 'APCA_PAPER_API_KEY_ID' });
});

it('探针不泄漏出站异常内容，不将无状态响应当成可交易', async () => {
  const adapter = createAlpacaExchange();
  for (const fetch of [async () => { throw Error('fixture-private'); }, async () => response(200, {})]) {
    const result = await adapter.probe(probeInput('live', { apiKey: 'k', apiSecret: 's' }, fetch));
    expect(result.capabilities[0]).toMatchObject({ available: false, state: 'unreachable' });
    expect(JSON.stringify(result)).not.toContain('fixture-private');
  }
});
