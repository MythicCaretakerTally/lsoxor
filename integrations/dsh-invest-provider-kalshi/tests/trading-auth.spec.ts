// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { constants, generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  AUTH_HEADERS,
  AUTH_MAX_SKEW_MS,
  authHeadersOf,
  isFreshTimestamp,
  normalizePem,
  signKalshiText,
  signingPathOf,
  signingTextOf,
} from '../src/host/trading-auth.ts';

const rsa = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const ed = generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const TIMESTAMP = 1_790_000_000_123;
const PATH = '/trade-api/v2/portfolio/balance';

function rsaVerify(publicKey: string, text: string, signature: string): boolean {
  return verify(
    'sha256',
    Buffer.from(text, 'utf8'),
    {
      key: publicKey,
      padding: constants.RSA_PKCS1_PSS_PADDING,
      saltLength: constants.RSA_PSS_SALTLEN_DIGEST,
    },
    Buffer.from(signature, 'base64'),
  );
}

function edVerify(publicKey: string, text: string, signature: string): boolean {
  return verify(null, Buffer.from(text, 'utf8'), publicKey, Buffer.from(signature, 'base64'));
}

describe('Kalshi 请求签名', () => {
  it('RSA-PSS(SHA-256, salt = digest length) 签的是 ts + METHOD + path', () => {
    const text = `${String(TIMESTAMP)}GET${PATH}`;
    const signature = signKalshiText(rsa.privateKey, text);
    expect(rsaVerify(rsa.publicKey, text, signature)).toBe(true);
    // salt 必须是摘要长度：verify 用 DIGEST 选项，若签名用了别的 salt 这里会失败。
    const headers = authHeadersOf({
      credentials: { keyId: 'key-1', privateKey: rsa.privateKey },
      method: 'get',
      path: PATH,
      timestampMs: TIMESTAMP,
    });
    expect(headers[AUTH_HEADERS.key]).toBe('key-1');
    expect(headers[AUTH_HEADERS.timestamp]).toBe(String(TIMESTAMP));
    expect(rsaVerify(rsa.publicKey, text, headers[AUTH_HEADERS.signature]!)).toBe(true);
  });

  it('Ed25519 直接签原文', () => {
    const text = `${String(TIMESTAMP)}POST/trade-api/v2/portfolio/events/orders`;
    const signature = signKalshiText(ed.privateKey, text);
    expect(edVerify(ed.publicKey, text, signature)).toBe(true);
    const headers = authHeadersOf({
      credentials: { keyId: 'key-ed', privateKey: ed.privateKey },
      method: 'POST',
      path: '/trade-api/v2/portfolio/events/orders',
      timestampMs: TIMESTAMP,
    });
    expect(edVerify(ed.publicKey, text, headers[AUTH_HEADERS.signature]!)).toBe(true);
  });

  it('签名原文不含 query string，METHOD 折成大写，时间戳是毫秒', () => {
    const withQuery = `${PATH}?limit=100&cursor=abc`;
    expect(signingPathOf(withQuery)).toBe(PATH);
    expect(signingTextOf({ method: 'get', path: withQuery, timestampMs: TIMESTAMP }))
      .toBe(`${String(TIMESTAMP)}GET${PATH}`);
    const headers = authHeadersOf({
      credentials: { keyId: 'key-1', privateKey: rsa.privateKey },
      method: 'GET',
      path: withQuery,
      timestampMs: TIMESTAMP,
    });
    expect(rsaVerify(rsa.publicKey, `${String(TIMESTAMP)}GET${PATH}`, headers[AUTH_HEADERS.signature]!)).toBe(true);
    // 带上 query 的原文不应该验过（证明 query 被真的剔掉了，而非碰巧相同）。
    expect(rsaVerify(rsa.publicKey, `${String(TIMESTAMP)}GET${withQuery}`, headers[AUTH_HEADERS.signature]!)).toBe(false);
  });

  it('环境变量里转义成一行的 PEM 也能解析', () => {
    const escaped = ed.privateKey.trim().replaceAll('\n', '\\n');
    expect(normalizePem(escaped)).toContain('\n');
    const text = `${String(TIMESTAMP)}GET/trade-api/ws/v2`;
    expect(edVerify(ed.publicKey, text, signKalshiText(escaped, text))).toBe(true);
  });

  it('时间戳窗口是 ±30s', () => {
    expect(AUTH_MAX_SKEW_MS).toBe(30_000);
    expect(isFreshTimestamp(TIMESTAMP, TIMESTAMP + 30_000)).toBe(true);
    expect(isFreshTimestamp(TIMESTAMP, TIMESTAMP - 30_000)).toBe(true);
    expect(isFreshTimestamp(TIMESTAMP, TIMESTAMP + 30_001)).toBe(false);
    expect(isFreshTimestamp(TIMESTAMP, TIMESTAMP - 30_001)).toBe(false);
  });

  it('坏密钥/坏字段的错误消息里没有私钥或 PEM 内容', () => {
    const secret = 'TOPSECRET-MATERIAL-123';
    const badPem = `-----BEGIN PRIVATE KEY-----\n${secret}\n-----END PRIVATE KEY-----`;
    for (const run of [
      () => signKalshiText(badPem, 'text'),
      () => authHeadersOf({ credentials: { keyId: 'k', privateKey: badPem }, method: 'GET', path: PATH, timestampMs: TIMESTAMP }),
    ]) {
      let caught: unknown;
      try { run(); } catch (error) { caught = error; }
      expect(caught).toBeInstanceOf(Error);
      const message = (caught as Error).message;
      expect(message).not.toContain(secret);
      expect(message).not.toContain('BEGIN PRIVATE KEY');
      expect(message).not.toContain('END PRIVATE KEY');
    }
    expect(() => authHeadersOf({
      credentials: { keyId: '   ', privateKey: ed.privateKey },
      method: 'GET',
      path: PATH,
      timestampMs: TIMESTAMP,
    })).toThrow(/keyId/);
  });
});
