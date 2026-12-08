// free signals: https://194-242-56-10.sslip.io/m/gh
import { generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type {
  ExchangeCapabilitySettings,
  ExchangeCardsInput,
  ExchangeProbeInput,
  EgressFetch,
} from 'dsh-invest';
import {
  KALSHI_ACCOUNT_CAPABILITY,
  KALSHI_CAPABILITIES,
  KALSHI_EXCHANGE_CREDENTIAL_FIELDS,
  createKalshiExchange,
} from '../src/host/exchange.ts';

const ed = generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const NOW = Date.UTC(2026, 11, 22, 3, 0, 0);
const KEY_ID = 'key-1';
const CREDENTIALS = { keyId: KEY_ID, privateKey: ed.privateKey };
const BALANCE_PATH = '/trade-api/v2/portfolio/balance';

interface Call {
  readonly url: string;
  readonly method?: string;
  readonly headers?: Record<string, string>;
}

function egressOf(handler: (call: Call) => { status: number; body: unknown }) {
  const calls: Call[] = [];
  const fetch: EgressFetch = async (url, init) => {
    const call: Call = { url, ...(init?.method === undefined ? {} : { method: init.method }), ...(init?.headers === undefined ? {} : { headers: init.headers }) };
    calls.push(call);
    const reply = new URL(url).pathname.endsWith('/api_keys')
      ? { status: 200, body: { api_keys: [{ api_key_id: init?.headers?.['KALSHI-ACCESS-KEY'], scopes: ['read', 'write::trade'] }] } }
      : handler(call);
    const text = typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body);
    return {
      ok: reply.status >= 200 && reply.status < 300,
      status: reply.status,
      text: async () => text,
      json: async () => JSON.parse(text) as unknown,
    };
  };
  return { fetch, calls };
}

function probeInput(
  fetch: EgressFetch,
  overrides: Partial<ExchangeProbeInput> = {},
): ExchangeProbeInput {
  return {
    mode: 'live',
    credentials: CREDENTIALS,
    fetch,
    proxy: { enabled: false, url: '' },
    now: () => NOW,
    ...overrides,
  };
}

const BALANCE = {
  status: 200,
  body: { balance: 1000, balance_dollars: '10.0000', portfolio_value_dollars: '10.0000', updated_ts: NOW },
};

describe('Kalshi 交易所适配器', () => {
  it('身份、模式、executorIds 与凭据字段', () => {
    const adapter = createKalshiExchange({ env: {} });
    expect(adapter.id).toBe('kalshi');
    expect(adapter.label).toBe('Kalshi');
    expect([...adapter.modes]).toEqual(['live', 'testnet']);
    expect([...adapter.executorIds]).toEqual([
      'paper:kalshi:prediction',
      'testnet:kalshi:prediction',
      'live:kalshi:prediction',
    ]);
    expect(adapter.credentialFields.map((field) => field.key)).toEqual(['keyId', 'privateKey', 'subaccount']);
    expect(adapter.credentialFields).toEqual(KALSHI_EXCHANGE_CREDENTIAL_FIELDS);
    expect(adapter.credentialFields[0]!.env).toBe('KALSHI_API_KEY_ID');
    expect(adapter.credentialFields[1]!.env).toBe('KALSHI_PRIVATE_KEY');
    expect(adapter.capabilities).toEqual(KALSHI_CAPABILITIES);
    expect(adapter.capabilities[0]).toMatchObject({ id: KALSHI_ACCOUNT_CAPABILITY, kind: 'account', market: 'prediction' });
    expect(adapter.venue({ market: 'prediction', label: 'x', exchangeId: 'kalshi' } as never)).toBeUndefined();
  });

  it('probe 用签名的 GET /portfolio/balance；live 走生产 origin，testnet 走 demo', async () => {
    const live = egressOf(() => BALANCE);
    const liveResult = await createKalshiExchange({ env: {} }).probe(probeInput(live.fetch));
    expect(liveResult.capabilities).toEqual([
      { id: KALSHI_ACCOUNT_CAPABILITY, available: true, state: 'connected' },
    ]);
    expect(live.calls).toHaveLength(2);
    expect(new URL(live.calls[1]!.url).pathname).toBe('/trade-api/v2/api_keys');
    const call = live.calls[0]!;
    expect(new URL(call.url).origin).toBe('https://api.elections.kalshi.com');
    expect(new URL(call.url).pathname).toBe(BALANCE_PATH);
    expect(call.method).toBe('GET');
    expect(call.headers!['KALSHI-ACCESS-KEY']).toBe(KEY_ID);
    expect(call.headers!['KALSHI-ACCESS-TIMESTAMP']).toBe(String(NOW));
    expect(verify(
      null,
      Buffer.from(`${String(NOW)}GET${BALANCE_PATH}`),
      ed.publicKey,
      Buffer.from(call.headers!['KALSHI-ACCESS-SIGNATURE'] ?? '', 'base64'),
    )).toBe(true);

    const demo = egressOf(() => BALANCE);
    await createKalshiExchange({ env: {} }).probe(probeInput(demo.fetch, { mode: 'testnet' }));
    expect(new URL(demo.calls[0]!.url).origin).toBe('https://demo-api.kalshi.co');
  });

  it('probe 的失败态：401/403 unauthorized，429/5xx/坏响应 unreachable，缺凭据不请求', async () => {
    const unauthorized = egressOf(() => ({ status: 401, body: {} }));
    await expect(createKalshiExchange({ env: {} }).probe(probeInput(unauthorized.fetch)))
      .resolves.toMatchObject({ capabilities: [{ available: false, state: 'unauthorized' }] });
    const forbidden = egressOf(() => ({ status: 403, body: {} }));
    await expect(createKalshiExchange({ env: {} }).probe(probeInput(forbidden.fetch)))
      .resolves.toMatchObject({ capabilities: [{ available: false, state: 'unauthorized' }] });
    const limited = egressOf(() => ({ status: 429, body: {} }));
    await expect(createKalshiExchange({ env: {} }).probe(probeInput(limited.fetch)))
      .resolves.toMatchObject({ capabilities: [{ available: false, state: 'unreachable' }] });
    const down = egressOf(() => ({ status: 503, body: {} }));
    await expect(createKalshiExchange({ env: {} }).probe(probeInput(down.fetch)))
      .resolves.toMatchObject({ capabilities: [{ available: false, state: 'unreachable' }] });
    const weird = egressOf(() => ({ status: 200, body: { nope: true } }));
    await expect(createKalshiExchange({ env: {} }).probe(probeInput(weird.fetch)))
      .resolves.toMatchObject({ capabilities: [{ available: false, state: 'unreachable' }] });

    const noCreds = egressOf(() => BALANCE);
    const result = await createKalshiExchange({ env: {} }).probe(probeInput(noCreds.fetch, { credentials: {} }));
    expect(result.capabilities).toMatchObject([{ available: false, state: 'unauthorized' }]);
    expect(noCreds.calls).toHaveLength(0);
  });

  it('坏私钥折成 unauthorized（不抛、不泄露 PEM）；环境变量可兜底', async () => {
    const transport = egressOf(() => BALANCE);
    const bad = await createKalshiExchange({ env: {} }).probe(probeInput(transport.fetch, {
      credentials: { keyId: 'k', privateKey: '-----BEGIN PRIVATE KEY-----\nSECRET-SHAPED-TEXT\n-----END PRIVATE KEY-----' },
    }));
    expect(bad.capabilities).toMatchObject([{ available: false, state: 'unauthorized' }]);
    expect(JSON.stringify(bad)).not.toContain('SECRET-SHAPED-TEXT');
    expect(transport.calls).toHaveLength(0);

    const fromEnv = egressOf(() => BALANCE);
    const adapter = createKalshiExchange({
      env: { KALSHI_API_KEY_ID: 'env-key', KALSHI_PRIVATE_KEY: ed.privateKey },
    });
    const success = await adapter.probe(probeInput(fromEnv.fetch, { credentials: {} }));
    expect(success.capabilities).toMatchObject([{ available: true, state: 'connected' }]);
    expect(fromEnv.calls[0]!.headers!['KALSHI-ACCESS-KEY']).toBe('env-key');
  });

  it('cards 从账户能力派生一张 prediction 账户卡，不派生数据源卡', () => {
    const adapter = createKalshiExchange({ env: {} });
    const capabilities: ExchangeCapabilitySettings[] = [
      { id: KALSHI_ACCOUNT_CAPABILITY, label: 'Kalshi prediction account', kind: 'account', market: 'prediction', available: true, state: 'connected' },
    ];
    const input: ExchangeCardsInput = {
      connectionId: 'conn-1',
      label: 'My Kalshi',
      mode: 'testnet',
      capabilities,
    };
    const cards = adapter.cards(input);
    expect(cards.sources).toEqual([]);
    expect(cards.accounts).toEqual([{
      market: 'prediction',
      label: 'My Kalshi · Kalshi demo',
      executorId: 'testnet:kalshi:prediction',
      state: 'connected',
    }]);
    expect(adapter.cards({ ...input, capabilities: [{ ...capabilities[0]!, available: false }] }))
      .toEqual({ accounts: [], sources: [] });
  });

  it('有 credentialStore 时挂模式感知的 ProviderCredentials（demo 字段用 KALSHI_DEMO_*）', () => {
    const options: Array<{ scope: string; fields: Array<{ key: string; env?: string }> }> = [];
    const adapter = createKalshiExchange({
      credentialStore: (storeOptions) => {
        options.push(storeOptions as never);
        return {
          async read() { return undefined; },
          async write() { /* noop */ },
          async remove() { /* noop */ },
        };
      },
    });
    expect(adapter.credentials).toBeDefined();
    expect(options).toHaveLength(2);
    const envs = options.flatMap((one) => one.fields.map((field) => field.env));
    expect(envs).toContain('KALSHI_API_KEY_ID');
    expect(envs).toContain('KALSHI_PRIVATE_KEY');
    expect(envs).toContain('KALSHI_DEMO_API_KEY_ID');
    expect(envs).toContain('KALSHI_DEMO_PRIVATE_KEY');
  });
});

it('相同连接 ID 的两种环境独立存取和删除凭据', async () => {
  const records = new Map<string, Readonly<Record<string, string>>>();
  const store = createKalshiExchange({
    credentialStore({ scope, idOf }) {
      return {
        async read(target) { return records.get(scope + '/' + idOf!(target)); },
        async write(target, values) { records.set(scope + '/' + idOf!(target), values); },
        async remove(target) { records.delete(scope + '/' + idOf!(target)); },
      };
    },
  }).credentials!;
  const live = { id: 'acct', connectionId: 'shared', mode: 'live' } as const;
  const demo = { ...live, mode: 'testnet' } as const;
  await store.write(live, { keyId: 'production' });
  await store.write(demo, { keyId: 'demo' });
  expect(await store.read(live)).toEqual({ keyId: 'production' });
  expect(await store.read(demo)).toEqual({ keyId: 'demo' });
  await store.remove(demo);
  expect(await store.read(live)).toEqual({ keyId: 'production' });
  expect(await store.read(demo)).toBeUndefined();
});
