// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { ExchangeCardsInput, ExchangeProbeInput } from 'dsh-invest';
import { createLongbridgeExchange } from '../src/host/exchange.ts';
import type { Call } from './helpers.ts';

const NOW = Date.parse('2024-01-02T14:35:00Z');
const CREDENTIALS = { appKey: 'ap_key', appSecret: 'secret', accessToken: 'ap_token' };

function fakeEgress(handler: (call: Call) => { status: number; body: string }) {
  const calls: Call[] = [];
  const fetch = async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
    const call: Call = {
      url,
      method: (init?.method ?? 'GET').toUpperCase(),
      headers: init?.headers ?? {},
      body: init?.body,
    };
    calls.push(call);
    const response = handler(call);
    return {
      ok: response.status >= 200 && response.status < 300,
      status: response.status,
      text: async () => response.body,
      json: async () => JSON.parse(response.body) as unknown,
    };
  };
  return { fetch, calls };
}

function probeInput(overrides: Partial<ExchangeProbeInput> = {}): ExchangeProbeInput {
  return {
    mode: 'live',
    credentials: CREDENTIALS,
    fetch: fakeEgress(() => ({
      status: 200,
      body: JSON.stringify({ code: 0, message: 'success', data: { list: [] } }),
    })).fetch,
    proxy: { enabled: false, url: '' },
    now: () => NOW,
    ...overrides,
  };
}

function cardsInput(capabilities: ExchangeCardsInput['capabilities']): ExchangeCardsInput {
  return {
    connectionId: 'longbridge-live-abc',
    label: '我的长桥',
    mode: 'live',
    capabilities,
  };
}

describe('长桥交易所适配器', () => {
  it('能力目录只有账户:行情由公开 venue 负责', () => {
    const adapter = createLongbridgeExchange({ env: {}, now: () => NOW, baseUrl: 'https://openapi.test' });
    expect(adapter.id).toBe('longbridge');
    expect(adapter.modes).toEqual(['live', 'testnet']);
    expect(adapter.executorIds).toEqual(['testnet:longbridge:stock', 'live:longbridge:stock']);
    expect(adapter.capabilities.map((capability) => capability.id)).toEqual(['longbridge-account']);
    expect(adapter.capabilities[0]).toMatchObject({ kind: 'account', market: 'stock' });
    expect(adapter.credentialFields.map((field) => field.key)).toEqual(['appKey', 'appSecret', 'accessToken']);
  });

  it('探针读一次 /v1/asset/account;成功即 connected,并派生一张账户卡', async () => {
    const { fetch, calls } = fakeEgress(() => ({
      status: 200,
      body: JSON.stringify({ code: 0, message: 'success', data: { list: [{ currency: 'HKD', total_cash: '1' }] } }),
    }));
    const adapter = createLongbridgeExchange({ env: {}, now: () => NOW, baseUrl: 'https://openapi.test' });
    const result = await adapter.probe(probeInput({ fetch }));

    expect(calls).toHaveLength(1);
    expect(new URL(calls[0]!.url).pathname).toBe('/v1/asset/account');
    expect(calls[0]!.headers['x-api-key']).toBe('ap_key');
    expect(calls[0]!.headers['authorization']).toBe('ap_token');
    expect(result.capabilities).toEqual([{ id: 'longbridge-account', available: true, state: 'connected' }]);

    const cards = adapter.cards(cardsInput(result.capabilities.map((capability) => ({
      ...capability,
      ...(adapter.capabilities[0] === undefined ? {} : {
        label: adapter.capabilities[0].label,
        kind: adapter.capabilities[0].kind,
        market: adapter.capabilities[0].market,
      }),
    }))));
    expect(cards.accounts).toEqual([{
      market: 'stock',
      label: '我的长桥 · 港股/美股',
      executorId: 'live:longbridge:stock',
      state: 'connected',
    }]);
    expect(cards.sources).toEqual([]);
  });

  it('401 单独归类为 unauthorized,并且不派生账户卡', async () => {
    const { fetch } = fakeEgress(() => ({
      status: 401,
      body: JSON.stringify({ code: 401, message: 'invalid token' }),
    }));
    const adapter = createLongbridgeExchange({ env: {}, now: () => NOW, baseUrl: 'https://openapi.test' });
    const result = await adapter.probe(probeInput({ fetch }));
    expect(result.capabilities[0]).toMatchObject({ available: false, state: 'unauthorized' });
    const cards = adapter.cards(cardsInput(result.capabilities.map((capability) => ({
      ...capability,
      kind: 'account',
      market: 'stock',
    }))));
    expect(cards.accounts).toEqual([]);
  });

  it('凭据不完整时直接 unauthorized,不发请求', async () => {
    const { fetch, calls } = fakeEgress(() => ({ status: 200, body: '{}' }));
    const adapter = createLongbridgeExchange({ env: {}, now: () => NOW, baseUrl: 'https://openapi.test' });
    const result = await adapter.probe(probeInput({ fetch, credentials: { appKey: 'only' } }));
    expect(calls).toHaveLength(0);
    expect(result.capabilities[0]).toMatchObject({ available: false, state: 'unauthorized' });
  });

  it('testnet 档加 x-papertrading(模拟盘)', async () => {
    const { fetch, calls } = fakeEgress(() => ({
      status: 200,
      body: JSON.stringify({ code: 0, data: { list: [] } }),
    }));
    const adapter = createLongbridgeExchange({ env: {}, now: () => NOW, baseUrl: 'https://openapi.test' });
    await adapter.probe(probeInput({ fetch, mode: 'testnet' }));
    expect(calls[0]!.headers['x-papertrading']).toBe('true');
  });

  it('不派生数据源:venue() 返回 undefined(核心的派生源拿不到 secret)', () => {
    const adapter = createLongbridgeExchange({ env: {}, now: () => NOW, baseUrl: 'https://openapi.test' });
    expect(adapter.venue({
      id: 'longbridge_stock_x',
      label: 'x',
      baseUrl: 'https://openapi.test',
      enabled: true,
      proxy: { mode: 'global', url: '' },
      connectionId: 'x',
      exchangeId: 'longbridge',
      market: 'stock',
    })).toBeUndefined();
  });
});
