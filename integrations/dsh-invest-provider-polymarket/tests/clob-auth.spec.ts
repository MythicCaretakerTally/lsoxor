// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  buildL1Headers,
  parsePolymarketIdentity,
  resolveClobAuth,
  type PolymarketCredentialValues,
} from '../src/host/clob-auth.ts';
import { buildL2Headers, clobRequest, hmacSignature } from '../src/host/clob-http.ts';
import { clobAuthTypedData } from '../src/host/clob-signing.ts';
import { hashTypedData } from '../src/host/crypto/eip712.ts';
import { recoverAddress, signatureFromHex } from '../src/host/crypto/secp256k1.ts';

const TEST_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const TEST_ADDRESS = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';
const SECRET = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

function base64Decode(secret: string): Buffer {
  const normalized = secret.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(normalized + '='.repeat((4 - (normalized.length % 4)) % 4), 'base64');
}

function expectedHmac(secret: string, timestamp: number, method: string, path: string, body: string): string {
  return createHmac('sha256', base64Decode(secret))
    .update(`${timestamp}${method}${path}${body}`, 'utf8')
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

describe('L1 EIP-712 headers', () => {
  it('signs ClobAuth with the derived address and nonce', () => {
    const headers = buildL1Headers({
      privateKey: TEST_KEY,
      timestamp: 1700000000,
      nonce: 7,
      chainId: 137,
    });
    expect(headers['POLY_ADDRESS']).toBe(TEST_ADDRESS);
    expect(headers['POLY_TIMESTAMP']).toBe('1700000000');
    expect(headers['POLY_NONCE']).toBe('7');
    const typed = clobAuthTypedData({
      address: TEST_ADDRESS,
      timestamp: '1700000000',
      nonce: 7,
      chainId: 137,
    });
    const parsed = signatureFromHex(headers['POLY_SIGNATURE']!)!;
    expect(recoverAddress(hashTypedData(typed), parsed)).toBe(TEST_ADDRESS);
  });

  it('defaults nonce to 0', () => {
    const headers = buildL1Headers({ privateKey: TEST_KEY, timestamp: 1700000000 });
    expect(headers['POLY_NONCE']).toBe('0');
  });
});

describe('L2 HMAC headers', () => {
  it('matches the official clob-client HMAC vector', () => {
    const signature = hmacSignature(SECRET, 1000000, 'test-sign', '/orders', '{"hash": "0x123"}');
    expect(signature).toBe('ZwAdJKvoYRlEKDkNMwd5BuwNNtg93kNaR_oU2HrfVvc=');
  });

  it('builds the five POLY_* headers over timestamp+method+path+body', () => {
    const timestamp = 1000000;
    const body = '{"hash": "0x123"}';
    const headers = buildL2Headers({
      credentials: {
        address: TEST_ADDRESS,
        apiKey: 'key-1',
        apiSecret: SECRET,
        passphrase: 'pass-1',
      },
      timestamp,
      method: 'POST',
      path: '/order',
      body,
    });
    expect(headers).toEqual({
      POLY_ADDRESS: TEST_ADDRESS,
      POLY_SIGNATURE: expectedHmac(SECRET, timestamp, 'POST', '/order', body),
      POLY_TIMESTAMP: String(timestamp),
      POLY_API_KEY: 'key-1',
      POLY_PASSPHRASE: 'pass-1',
    });
  });

  it('does not include the query string in the signed path', () => {
    const withoutQuery = buildL2Headers({
      credentials: { address: TEST_ADDRESS, apiKey: 'k', apiSecret: SECRET, passphrase: 'p' },
      timestamp: 1000000,
      method: 'GET',
      path: '/data/orders',
    });
    const withQuery = buildL2Headers({
      credentials: { address: TEST_ADDRESS, apiKey: 'k', apiSecret: SECRET, passphrase: 'p' },
      timestamp: 1000000,
      method: 'GET',
      path: '/data/orders?market=0xabc',
    });
    expect(withQuery.POLY_SIGNATURE).toBe(withoutQuery.POLY_SIGNATURE);
  });

  it('normalizes base64url secrets and keeps the padding', () => {
    const raw = Buffer.from([0xfb, 0xff, 0x01, 0x02]).toString('base64');
    const urlSafe = raw.replace(/\+/g, '-').replace(/\//g, '_');
    const base64 = buildL2Headers({
      credentials: { address: TEST_ADDRESS, apiKey: 'k', apiSecret: raw, passphrase: 'p' },
      timestamp: 1000000,
      method: 'GET',
      path: '/x',
    });
    const base64url = buildL2Headers({
      credentials: { address: TEST_ADDRESS, apiKey: 'k', apiSecret: urlSafe, passphrase: 'p' },
      timestamp: 1000000,
      method: 'GET',
      path: '/x',
    });
    expect(base64url.POLY_SIGNATURE).toBe(base64.POLY_SIGNATURE);
    expect(base64url.POLY_SIGNATURE!.endsWith('=') || base64url.POLY_SIGNATURE!.length % 4 === 0).toBe(true);
  });
});

describe('credential parsing', () => {
  const base: PolymarketCredentialValues = {
    privateKey: TEST_KEY,
    apiKey: 'key',
    apiSecret: SECRET,
    passphrase: 'pass',
  };

  it('derives the signer and defaults EOA maker to it', () => {
    const parsed = parsePolymarketIdentity(base);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.identity.signerAddress).toBe(TEST_ADDRESS);
    expect(parsed.identity.funderAddress).toBe(TEST_ADDRESS);
    expect(parsed.identity.signatureType).toBe(0);
    expect(parsed.identity.canSign).toBe(true);
  });

  it('requires a funder for proxy / safe / deposit wallets', () => {
    for (const signatureType of ['1', '2', '3']) {
      const parsed = parsePolymarketIdentity({ ...base, signatureType });
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.message).toContain('funderAddress');
    }
  });

  it('rejects a mismatched address or partial API triple', () => {
    const mismatch = parsePolymarketIdentity({ ...base, address: '0x0000000000000000000000000000000000000001' });
    expect(mismatch.ok).toBe(false);
    const partial = parsePolymarketIdentity({ ...base, apiSecret: undefined });
    expect(partial.ok).toBe(false);
    if (!partial.ok) expect(partial.message).toContain('apiSecret');
  });

  it('rejects EOA funder != signer and invalid signature type', () => {
    const eoa = parsePolymarketIdentity({ ...base, funderAddress: '0x0000000000000000000000000000000000000002' });
    expect(eoa.ok).toBe(false);
    const badType = parsePolymarketIdentity({ ...base, signatureType: '9' });
    expect(badType.ok).toBe(false);
  });

  it('allows read-only L2 identity with address + API creds and no private key', () => {
    const parsed = parsePolymarketIdentity({
      address: TEST_ADDRESS,
      apiKey: 'key',
      apiSecret: SECRET,
      passphrase: 'pass',
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.identity.canSign).toBe(false);
  });
});

describe('CLOB API credential derivation', () => {
  function jsonResponse(status: number, body: unknown) {
    return { status, text: async () => JSON.stringify(body) };
  }

  it('uses existing API credentials without any fetch', async () => {
    const parsed = parsePolymarketIdentity({
      privateKey: TEST_KEY,
      apiKey: 'key',
      apiSecret: SECRET,
      passphrase: 'pass',
    });
    if (!parsed.ok) throw new Error('parse failed');
    let calls = 0;
    const auth = await resolveClobAuth(parsed.identity, {
      fetch: async () => { calls += 1; return jsonResponse(200, {}); },
      baseUrl: 'https://clob.test',
      now: () => 1700000000000,
    });
    expect(auth).toMatchObject({ apiKey: 'key', apiSecret: SECRET, passphrase: 'pass', source: 'provided' });
    expect(calls).toBe(0);
  });

  it('derives L2 credentials with a real L1 signature and falls back to create', async () => {
    const parsed = parsePolymarketIdentity({ privateKey: TEST_KEY });
    if (!parsed.ok) throw new Error('parse failed');
    const requests: { method?: string; headers?: Record<string, string>; url: string }[] = [];
    const fetch = async (url: string, init?: { method?: string; headers?: Record<string, string> }) => {
      requests.push({ url, ...(init?.method === undefined ? {} : { method: init.method }), ...(init?.headers === undefined ? {} : { headers: init.headers }) });
      if (url.includes('/auth/derive-api-key')) return jsonResponse(400, { error: 'Could not derive api key!' });
      if (url.includes('/auth/api-key')) return jsonResponse(200, { apiKey: 'new-key', secret: SECRET, passphrase: 'new-pass' });
      return jsonResponse(404, {});
    };
    const auth = await resolveClobAuth(parsed.identity, {
      fetch,
      baseUrl: 'https://clob.test',
      now: () => 1700000000000,
    });
    expect(auth).toMatchObject({ apiKey: 'new-key', passphrase: 'new-pass', source: 'created' });
    expect(requests.map((request) => request.method)).toEqual(['GET', 'POST']);
    const first = requests[0]!;
    expect(first.url).toBe('https://clob.test/auth/derive-api-key');
    expect(first.headers?.['POLY_ADDRESS']).toBe(TEST_ADDRESS);
    expect(first.headers?.['POLY_TIMESTAMP']).toBe('1700000000');
    expect(first.headers?.['POLY_NONCE']).toBe('0');
    const typed = clobAuthTypedData({
      address: TEST_ADDRESS,
      timestamp: '1700000000',
      nonce: 0,
    });
    const parsedSignature = signatureFromHex(first.headers?.['POLY_SIGNATURE'] ?? '');
    expect(parsedSignature).toBeDefined();
    expect(recoverAddress(hashTypedData(typed), parsedSignature!)).toBe(TEST_ADDRESS);
  });

  it('refuses to create credentials when allowCreate is false', async () => {
    const parsed = parsePolymarketIdentity({ privateKey: TEST_KEY });
    if (!parsed.ok) throw new Error('parse failed');
    const fetch = async () => jsonResponse(400, { error: 'Could not derive api key!' });
    const module = await import('../src/host/clob-auth.ts');
    await expect(module.deriveOrCreateApiCredentials(parsed.identity, {
      fetch,
      baseUrl: 'https://clob.test',
      now: () => 1700000000000,
      allowCreate: false,
    })).rejects.toMatchObject({ code: 'unauthorized' });
  });
});

describe('clobRequest request building', () => {
  it('signs the exact JSON body and excludes query from the HMAC path', async () => {
    const captured: { url?: string; method?: string; headers?: Record<string, string>; body?: string } = {};
    const result = await clobRequest(async (url, init) => {
      captured.url = url;
      captured.method = init?.method;
      captured.headers = init?.headers;
      captured.body = init?.body;
      return { status: 200, text: async () => '{"ok":true}' };
    }, 'https://clob.test', {
      method: 'POST',
      path: '/order',
      query: { sign: 'ignored' },
      body: { deferExec: false, order: { salt: 1 } },
      l2: { address: TEST_ADDRESS, apiKey: 'key', apiSecret: SECRET, passphrase: 'pass' },
      now: () => 1700000000000,
    });
    expect(result).toEqual({ status: 200, body: { ok: true }, text: '{"ok":true}' });
    expect(captured.url).toBe('https://clob.test/order?sign=ignored');
    expect(captured.method).toBe('POST');
    expect(captured.headers?.['Content-Type']).toBe('application/json');
    expect(captured.headers?.['POLY_SIGNATURE']).toBe(
      expectedHmac(SECRET, 1700000000, 'POST', '/order', captured.body!),
    );
    expect(captured.body).toBe(JSON.stringify({ deferExec: false, order: { salt: 1 } }));
  });

  it('throws unknown on transport failures without echoing credentials', async () => {
    await expect(clobRequest(async () => { throw new Error('socket hang up'); }, 'https://clob.test', {
      method: 'GET',
      path: '/balance-allowance',
      l2: { address: TEST_ADDRESS, apiKey: 'super-secret-key', apiSecret: SECRET, passphrase: 'secret-pass' },
      now: () => 1700000000000,
    })).rejects.toMatchObject({ code: 'unknown' });
  });

  it('keeps a non-2xx response as a result for the caller to classify', async () => {
    const result = await clobRequest(async () => ({ status: 401, text: async () => '{"error":"Invalid API key"}' }), 'https://clob.test', {
      method: 'GET',
      path: '/balance-allowance',
      l2: { address: TEST_ADDRESS, apiKey: 'k', apiSecret: SECRET, passphrase: 'p' },
      now: () => 1700000000000,
    });
    expect(result.status).toBe(401);
    expect(result.body).toEqual({ error: 'Invalid API key' });
  });
});
