import { describe, expect, it } from 'vitest';
import type { EgressFetch, ExchangeCardsInput, ExchangeProbeInput } from 'dsh-invest';
import {
  API_SECRET,
  FIXED_NOW,
  TEST_ADDRESS,
  credentialsOf,
  defaultCredentials,
  mockFetch,
  type MockHandler,
} from './clob-mock.ts';
import { POLYMARKET_CREDENTIAL_FIELDS } from '../src/shared/credentials.ts';
import {
  POLYMARKET_CAPABILITIES,
  POLYMARKET_EXECUTOR_IDS,
  createPolymarketExchange,
} from '../src/host/exchange.ts';

function probeInput(handler: MockHandler, credentials: Readonly<Record<string, string>>): ExchangeProbeInput {
  const { fetch } = mockFetch(handler);
  return {
    mode: 'live',
    credentials,
    fetch: fetch as unknown as EgressFetch,
    proxy: { enabled: false, url: '' },
    now: () => FIXED_NOW,
  };
}

describe('Polymarket exchange adapter', () => {
  it('advertises exactly the live executor and shares the credential fields', () => {
    const adapter = createPolymarketExchange();
    expect(adapter.id).toBe('polymarket');
    expect(adapter.modes).toEqual(['live']);
    expect(adapter.executorIds).toEqual([...POLYMARKET_EXECUTOR_IDS]);
    expect(adapter.executorIds).toContain('live:polymarket:prediction');
    expect(adapter.executorIds).toContain('paper:polymarket:prediction');
    expect(adapter.credentialFields).toEqual(POLYMARKET_CREDENTIAL_FIELDS);
    expect(adapter.capabilities).toEqual(POLYMARKET_CAPABILITIES);
  });

  it('probe succeeds with a real L2 balance read', async () => {
    const handler: MockHandler = (request) => request.url.pathname === '/balance-allowance'
      ? { status: 200, body: { balance: '1230000' } }
      : { status: 404, body: {} };
    const result = await createPolymarketExchange().probe(probeInput(handler, defaultCredentials()));
    expect(result.capabilities).toEqual([{
      id: 'account',
      available: true,
      state: 'connected',
    }]);
  });

  it('maps 401 to unauthorized, network errors to unreachable, and missing credentials to unauthorized', async () => {
    let unauthorizedCalls = 0;
    const unauthorized = await createPolymarketExchange().probe(probeInput(
      () => { unauthorizedCalls += 1; return { status: 401, body: { error: 'Invalid API key' } }; },
      defaultCredentials(),
    ));
    expect(unauthorized.capabilities[0]).toMatchObject({ available: false, state: 'unauthorized' });
    expect(unauthorizedCalls).toBe(1);

    const unreachable = await createPolymarketExchange().probe(probeInput(
      () => { throw new Error('network down'); },
      defaultCredentials(),
    ));
    expect(unreachable.capabilities[0]).toMatchObject({ available: false, state: 'unreachable' });

    let missingCalls = 0;
    const missing = await createPolymarketExchange().probe(probeInput(
      () => { missingCalls += 1; return { status: 200, body: {} }; },
      {},
    ));
    expect(missing.capabilities[0]).toMatchObject({ available: false, state: 'unauthorized' });
    expect(missingCalls).toBe(0);
  });

  it('reports read-only when only L2 credentials (no private key) are supplied', async () => {
    const handler: MockHandler = (request) => request.url.pathname === '/balance-allowance'
      ? { status: 200, body: { balance: '0' } }
      : { status: 404, body: {} };
    const result = await createPolymarketExchange().probe(probeInput(handler, {
      address: TEST_ADDRESS,
      apiKey: 'k',
      apiSecret: API_SECRET,
      passphrase: 'p',
    }));
    expect(result.capabilities[0]).toMatchObject({ available: true, state: 'read-only' });
  });

  it('derives CLOB API credentials with L1 headers when only a private key is configured', async () => {
    const mock = mockFetch((request) => {
      if (request.url.pathname === '/auth/derive-api-key') return { status: 400, body: { error: 'Could not derive api key!' } };
      if (request.url.pathname === '/auth/api-key') {
        return { status: 200, body: { apiKey: 'new-key', secret: API_SECRET, passphrase: 'new-pass' } };
      }
      if (request.url.pathname === '/balance-allowance') return { status: 200, body: { balance: '0' } };
      return { status: 404, body: {} };
    });
    const adapter = createPolymarketExchange();
    const input = probeInput(() => ({ status: 404, body: {} }), { privateKey: defaultCredentials()['privateKey']! });
    // 用同一个 mock.fetch 与记录数组，替换 probeInput 里的 fetch。
    const result = await adapter.probe({ ...input, fetch: mock.fetch as unknown as EgressFetch });
    expect(result.capabilities[0]).toMatchObject({ available: true, state: 'connected' });
    expect(mock.requests.map((request) => `${request.method} ${request.url.pathname}`)).toEqual([
      'GET /auth/derive-api-key',
      'POST /auth/api-key',
      'GET /balance-allowance',
    ]);
    expect(mock.requests[0]!.headers['POLY_NONCE']).toBe('0');
    expect(mock.requests[2]!.headers['POLY_API_KEY']).toBe('new-key');
  });

  it('cards only derive accounts for an available capability and never sources', () => {
    const adapter = createPolymarketExchange();
    const base = {
      connectionId: 'conn-1',
      label: 'My account',
      mode: 'live' as const,
    };
    const connected = adapter.cards({
      ...base,
      capabilities: [{
        id: 'account',
        label: 'Polymarket CLOB account (pUSD collateral)',
        kind: 'account',
        market: 'prediction',
        available: true,
        state: 'connected',
      }],
    } as ExchangeCardsInput);
    expect(connected.accounts).toEqual([{
      market: 'prediction',
      label: 'My account · Polymarket',
      executorId: 'live:polymarket:prediction',
      state: 'connected',
    }]);
    expect(connected.sources).toEqual([]);

    const unavailable = adapter.cards({ ...base, capabilities: [{ id: 'account', available: false, state: 'unauthorized' }] });
    expect(unavailable).toEqual({ accounts: [], sources: [] });
    expect(adapter.venue({
      id: 'x',
      label: 'x',
      exchangeId: 'polymarket',
      market: 'prediction',
      enabled: true,
    } as never)).toBeUndefined();
  });

  it('wires the provider credential store only when the host factory is supplied', () => {
    expect(createPolymarketExchange().credentials).toBeUndefined();
    const store = createPolymarketExchange({
      credentialStore: () => credentialsOf(undefined),
    });
    expect(store.credentials).toBeDefined();
  });
});
