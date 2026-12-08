import { describe, expect, it } from 'vitest';
import { createDatasets } from '../src/host/datasets/factory.ts';
import { filingsDatasets } from '../src/host/datasets/filings.ts';
import { envAuth, openGate, portOf } from './helpers.ts';

const BASE = 'https://example.test/api/v1';
const providers = () => createDatasets(filingsDatasets(), { auth: envAuth('k'), gate: openGate(), base: BASE });
const byId = (id: string) => providers().find((one) => one.id === id)!;
const ctxOf = (params: Record<string, unknown>, port: unknown) => ({ params, port, signal: new AbortController().signal }) as never;

describe('公告、电话会与 AI dataset', () => {
  it('5 个 id 与大载荷例外', () => {
    expect(filingsDatasets()).toHaveLength(5);
    expect(byId('finnhub:transcript').maxBytes).toBe(1_048_576);
    expect(byId('finnhub:ai-chat').maxBytes).toBe(1_048_576);
  });

  it('电话会列表与单篇', async () => {
    const fake = portOf(() => ({ status: 200, body: {} }));
    await byId('finnhub:transcript-list').read(ctxOf({ ticker: 'AAPL' }, fake.port));
    expect(fake.calls[0]!.url).toBe(`${BASE}/stock/transcripts/list?symbol=AAPL`);
    await byId('finnhub:transcript').read(ctxOf({ id: 't-1' }, fake.port));
    expect(fake.calls[1]!.url).toBe(`${BASE}/stock/transcripts?id=t-1`);
  });

  it('AI 聊天是 POST，query 折成 messages', async () => {
    const fake = portOf(() => ({ status: 200, body: { content: 'ok' } }));
    await byId('finnhub:ai-chat').read(ctxOf({ query: 'what is AAPL' }, fake.port));
    expect(fake.calls[0]!.method).toBe('POST');
    expect(fake.calls[0]!.body).toBe(JSON.stringify({ messages: [{ role: 'user', content: 'what is AAPL' }] }));
  });

  it('电话会直播窗口可空', async () => {
    const fake = portOf(() => ({ status: 200, body: {} }));
    await byId('finnhub:earnings-call-live').read(ctxOf({}, fake.port));
    expect(fake.calls[0]!.url).toBe(`${BASE}/stock/earnings-call-live`);
  });
});
