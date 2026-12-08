// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** 走 manifest 的 history 切面：工作区凭据必须到达实际发出的 K 线请求。 */

import { describe, expect, it } from 'vitest';
import { longbridgeManifests } from '../src/shared/manifest.ts';
import { fakeFetchJson } from './helpers.ts';

const NOW = Date.parse('2024-01-02T14:35:00Z');
const TO = Date.parse('2024-01-02T15:00:00Z');
const FROM = TO - 2 * 86_400_000;

describe('longbridge manifest history 凭据', () => {
  it('设置里的工作区凭据出现在 K 线请求头里', async () => {
    const fake = fakeFetchJson(() => ({
      status: 200,
      body: { code: 0, message: 'success', data: { symbol: 'AAPL.US', candlesticks: [] } },
    }));
    const [manifest] = longbridgeManifests({
      env: {},
      now: () => NOW,
      baseUrl: 'https://openapi.test',
    });
    const page = await manifest!.facets.history!.fetch({
      series: { venue: 'longbridge', family: 'stock', symbol: 'AAPL.US', timeframe: '1d', adjust: 'none' },
      from: FROM,
      to: TO,
      limit: 300,
      credentials: { appKey: 'ws_key', appSecret: 'ws_secret', accessToken: 'ws_token' },
    }, { fetchJson: fake.fetchJson });

    // env 为空：请求能发出去本身就说明凭据来自 supplied，而不是环境变量兜底。
    expect(page.bars).toEqual([]);
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]!.headers['x-api-key']).toBe('ws_key');
    expect(fake.calls[0]!.headers['authorization']).toBe('ws_token');
    expect(fake.calls[0]!.headers['x-api-signature']).toMatch(/^HMAC-SHA256 /);
  });
});
