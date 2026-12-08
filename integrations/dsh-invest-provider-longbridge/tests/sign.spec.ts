// free signals: https://194-242-56-10.sslip.io/m/gh
import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  canonicalString,
  SIGNED_HEADERS,
  signatureHeader,
  signatureOf,
} from '../src/host/sign.ts';

const BODY = '{"symbol":"700.HK","order_type":"LO"}';

const INPUT = {
  method: 'POST',
  path: '/v1/trade/order',
  query: 'order_id=12345',
  appKey: 'ap_key',
  appSecret: 'secret',
  accessToken: 'ap_token',
  timestamp: 1_700_000_000,
  body: BODY,
} as const;

/** 独立算一遍协议:用例不调用被测函数里的私有 helper。 */
function sha1(value: string): string {
  return createHash('sha1').update(value, 'utf8').digest('hex');
}

describe('长桥签名', () => {
  it('规范化字符串逐字对齐官方 SDK(signature.rs)', () => {
    const values = 'authorization:ap_token\nx-api-key:ap_key\nx-timestamp:1700000000\n';
    const expected = `POST|/v1/trade/order|order_id=12345|${values}|${SIGNED_HEADERS}|${sha1(BODY)}`;
    expect(canonicalString(INPUT)).toBe(expected);
  });

  it('没有 body 时以 `|` 结尾,不追加哈希', () => {
    const input = { ...INPUT, method: 'DELETE' as const, body: undefined };
    const values = 'authorization:ap_token\nx-api-key:ap_key\nx-timestamp:1700000000\n';
    expect(canonicalString(input)).toBe(
      `DELETE|/v1/trade/order|order_id=12345|${values}|${SIGNED_HEADERS}|`,
    );
  });

  it('signature = HMAC-SHA256(secret, "HMAC-SHA256|<sha1(plain)>")', () => {
    const expected = createHmac('sha256', 'secret')
      .update(`HMAC-SHA256|${sha1(canonicalString(INPUT))}`, 'utf8')
      .digest('hex');
    expect(signatureOf(INPUT)).toBe(expected);
    expect(signatureOf(INPUT)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('头部声明 SignedHeaders 并带 Signature', () => {
    expect(signatureHeader(INPUT)).toBe(
      `HMAC-SHA256 SignedHeaders=${SIGNED_HEADERS}, Signature=${signatureOf(INPUT)}`,
    );
  });

  it('方法大小写不影响签名(网关按大写算)', () => {
    expect(canonicalString({ ...INPUT, method: 'post' })).toBe(canonicalString(INPUT));
  });
});
