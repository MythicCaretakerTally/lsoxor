// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import {
  baseUrlOf,
  buildSignedRequest,
  credentialsFromEnv,
  credentialsFromRecord,
  isRateLimited,
  isUnauthorized,
  LongbridgeApiError,
  LongbridgeRateLimitError,
  MISSING_CREDENTIALS_MESSAGE,
  parseEnvelopeText,
  resolveCredentials,
} from '../src/host/rest.ts';

const CREDENTIALS = { appKey: 'ap_key', appSecret: 'secret', accessToken: 'ap_token' };

describe('网关与凭据', () => {
  it('默认走官方 .com;区域 cn 走 .cn;显式变量优先', () => {
    expect(baseUrlOf({})).toBe('https://openapi.longbridge.com');
    expect(baseUrlOf({ LONGBRIDGE_REGION: 'cn' })).toBe('https://openapi.longbridge.cn');
    expect(baseUrlOf({ LONGBRIDGE_HTTP_URL: 'https://gateway.test/' })).toBe('https://gateway.test');
    expect(baseUrlOf({
      DSH_INVEST_LONGBRIDGE_BASE: 'https://custom.test',
      LONGBRIDGE_HTTP_URL: 'https://ignored.test',
    })).toBe('https://custom.test');
  });

  it('环境变量读 LONGBRIDGE_* 并把 LONGPORT_* 当旧名兜底', () => {
    expect(credentialsFromEnv({})).toBeUndefined();
    expect(credentialsFromEnv({ LONGBRIDGE_APP_KEY: 'k' })).toBeUndefined();
    expect(credentialsFromEnv({
      LONGBRIDGE_APP_KEY: 'k',
      LONGBRIDGE_APP_SECRET: 's',
      LONGBRIDGE_ACCESS_TOKEN: 't',
    })).toEqual({ appKey: 'k', appSecret: 's', accessToken: 't' });
    expect(credentialsFromEnv({
      LONGPORT_APP_KEY: 'k',
      LONGPORT_APP_SECRET: 's',
      LONGPORT_ACCESS_TOKEN: 't',
    })).toEqual({ appKey: 'k', appSecret: 's', accessToken: 't' });
  });

  it('OAuth 2.0:token + client id,不需要 app secret', () => {
    expect(credentialsFromEnv({
      LONGBRIDGE_OAUTH_TOKEN: 'tok',
      LONGBRIDGE_CLIENT_ID: 'client-uuid',
    })).toEqual({ appKey: 'client-uuid', appSecret: '', accessToken: 'Bearer tok' });
    expect(credentialsFromRecord({
      appKey: 'client-uuid',
      appSecret: '',
      accessToken: 'Bearer tok',
    })).toEqual({ appKey: 'client-uuid', appSecret: '', accessToken: 'Bearer tok' });
    // 没有 Bearer 前缀又没 secret:不把它猜成 OAuth。
    expect(credentialsFromRecord({ appKey: 'k', accessToken: 't' })).toBeUndefined();
  });

  it('账户注入的密钥逐项优先,环境变量只补缺', () => {
    const env = { LONGPORT_APP_SECRET: 'env-secret' };
    expect(resolveCredentials({ appKey: 'k', accessToken: 't' }, env)).toEqual({
      appKey: 'k',
      appSecret: 'env-secret',
      accessToken: 't',
    });
    expect(resolveCredentials({}, env)).toBeUndefined();
  });

  it('缺凭据的消息同时说清行情与交易两套来源', () => {
    expect(MISSING_CREDENTIALS_MESSAGE).toContain('LONGBRIDGE_APP_KEY');
    expect(MISSING_CREDENTIALS_MESSAGE).toContain('设置');
  });
});

describe('签名的请求形状', () => {
  it('GET 无 body 时不带 content-type,query 进入 URL 与签名', () => {
    const signed = buildSignedRequest({
      baseUrl: 'https://openapi.test',
      credentials: CREDENTIALS,
      method: 'GET',
      path: '/v1/trade/order',
      query: { order_id: 123, skipped: undefined },
      timestamp: 1_700_000_000,
    });
    expect(signed.url).toBe('https://openapi.test/v1/trade/order?order_id=123');
    expect(signed.init.headers['content-type']).toBeUndefined();
    expect(signed.init.body).toBeUndefined();
    expect(signed.init.headers['x-timestamp']).toBe('1700000000');
    expect(signed.init.headers['authorization']).toBe('ap_token');
    expect(signed.init.headers['x-api-signature']).toMatch(/Signature=[0-9a-f]{64}$/);
  });

  it('POST 带 body 时带 content-type,且 body 只序列化一次', () => {
    const signed = buildSignedRequest({
      baseUrl: 'https://openapi.test',
      credentials: CREDENTIALS,
      method: 'POST',
      path: '/v1/trade/order',
      body: { symbol: '700.HK', submitted_quantity: '100' },
      timestamp: 1_700_000_000,
    });
    expect(signed.init.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(signed.init.body).toBe('{"symbol":"700.HK","submitted_quantity":"100"}');
  });

  it('OAuth 模式:发 Bearer、不加签名头,X-Api-Key 用 client id', () => {
    const signed = buildSignedRequest({
      baseUrl: 'https://openapi.test',
      credentials: { appKey: 'client-uuid', appSecret: '', accessToken: 'Bearer tok' },
      method: 'POST',
      path: '/quote/quotes',
      body: { symbol: ['700.HK'] },
      timestamp: 1_700_000_000,
    });
    expect(signed.init.headers['authorization']).toBe('Bearer tok');
    expect(signed.init.headers['x-api-key']).toBe('client-uuid');
    expect(signed.init.headers['x-api-signature']).toBeUndefined();
  });

  it('us_ 前缀的凭据走 us 数据中心;模拟盘加 x-papertrading', () => {
    const signed = buildSignedRequest({
      baseUrl: 'https://openapi.test',
      credentials: { appKey: 'us_key', appSecret: 'secret', accessToken: 'us_token' },
      method: 'GET',
      path: '/v1/asset/account',
      timestamp: 1_700_000_000,
      paper: true,
    });
    expect(signed.init.headers['x-dc-region']).toBe('us');
    expect(signed.init.headers['x-papertrading']).toBe('true');
  });
});

describe('响应信封与错误', () => {
  it('code=0 取 data;code!=0 抛结构化错误', () => {
    expect(parseEnvelopeText('{"code":0,"message":"success","data":{"orders":[]}}')).toEqual({ orders: [] });
    expect(parseEnvelopeText('{"code":0,"message":"success","data":null}')).toBeNull();
    expect(parseEnvelopeText('')).toBeUndefined();
    expect(() => parseEnvelopeText('{"code":301600,"message":"invalid request"}'))
      .toThrow(LongbridgeApiError);
  });

  it('鉴权错误识别六位错误码(401004)与 token invalid', () => {
    expect(isUnauthorized(new LongbridgeApiError(401004, 'token invalid'))).toBe(true);
    expect(isUnauthorized(new LongbridgeApiError(403, 'forbidden'))).toBe(true);
    expect(isUnauthorized(new Error('invalid api-key'))).toBe(true);
    expect(isUnauthorized(new Error('network down'))).toBe(false);
  });

  it('限速识别 429 与专用错误', () => {
    expect(isRateLimited(new Error('HTTP 429'))).toBe(true);
    expect(isRateLimited(new Error('rate limit exceeded'))).toBe(true);
    expect(isRateLimited(new LongbridgeRateLimitError('slow down'))).toBe(true);
    expect(isRateLimited(new Error('boom'))).toBe(false);
  });
});
