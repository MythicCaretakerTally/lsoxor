// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * AI 客户端 wire:2xx 里的业务失败不能被当成空快照(否则会覆盖首屏缓存)。
 */

import { describe, expect, it } from 'vitest';
import { createAiApi } from '../../src/client/ai.ts';

function fetcher(body: unknown, status = 200): () => Promise<Response> {
  return async () => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('AI 客户端 wire', () => {
  it('values 的 200 {ok:false} 返回失败,不返回空快照', async () => {
    const api = createAiApi({ fetcher: fetcher({ ok: false, code: 'ai-busy', message: 'busy' }) });
    await expect(api.values('g')).resolves.toMatchObject({ ok: false, code: 'ai-busy' });
  });

  it('refresh 的 200 {ok:false} 同样返回失败', async () => {
    const api = createAiApi({ fetcher: fetcher({ ok: false, code: 'ai-busy', message: 'busy' }) });
    await expect(api.refresh('g', 'c', 'zh')).resolves.toMatchObject({ ok: false, code: 'ai-busy' });
  });

  it('runs 的 200 {ok:false} 同样返回失败', async () => {
    const api = createAiApi({ fetcher: fetcher({ ok: false, code: 'ai-column-missing', message: 'gone' }) });
    await expect(api.runs('g', 'c')).resolves.toMatchObject({ ok: false, code: 'ai-column-missing' });
  });
});
