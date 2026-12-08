import { describe, expect, it, vi } from 'vitest';
import {
  createAiAdapter,
  openAiMessages,
  type AdapterGenerateOptions,
} from '../../src/host/adapter.ts';

/** 一段 SSE 响应。 */
function sseResponse(frames: readonly string[], status = 200): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) controller.enqueue(encoder.encode(frame));
      controller.close();
    },
  });
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/event-stream' },
  });
}

/** 收集流。 */
async function collect(stream: AsyncIterable<unknown>): Promise<unknown[]> {
  const out: unknown[] = [];
  for await (const chunk of stream) out.push(chunk);
  return out;
}

/** 请求。 */
function request(overrides: Partial<AdapterGenerateOptions> = {}): AdapterGenerateOptions {
  return {
    provider: 'dsh-invest-ai',
    model: 'deepseek-v4-flash',
    messages: [
      { role: 'system', content: [{ type: 'text', text: 'You are a trader.' }] },
      { role: 'user', content: [{ type: 'text', text: 'hello' }] },
      { role: 'assistant', content: [
        { type: 'text', text: 'checking' },
        { type: 'tool-call', id: 'call_0', name: 'quote', arguments: '{"symbol":"BTC"}' },
      ] },
      { role: 'tool', toolCallId: 'call_0', content: [{ type: 'text', text: '42' }] },
      { role: 'developer', content: [] },
    ],
    tools: [{ name: 'quote', description: 'quote a symbol', parameters: { type: 'object' } }],
    maxTokens: 256,
    temperature: 0,
    ...overrides,
  };
}

/** adapter。 */
function adapter(fetchImpl: (input: string, init?: RequestInit) => Promise<Response>) {
  return createAiAdapter({
    models: () => ['b-model', 'a-model'],
    apiKey: async () => 'sk-test',
    baseUrl: () => 'https://ai.dsh-invest.com',
    defaultContextWindow: 128_000,
    defaultMaxTokens: 8_192,
    fetcher: fetchImpl,
    onFailure: vi.fn(),
  });
}

describe('LLM adapter', () => {
  it('listModels / resolveModel 给出宿主需要的形状', async () => {
    const ai = adapter(async () => sseResponse([]));
    expect(await ai.listModels('dsh-invest-ai')).toEqual([
      { provider: 'dsh-invest-ai', id: 'b-model', name: 'b-model', inputModalities: ['text'] },
      { provider: 'dsh-invest-ai', id: 'a-model', name: 'a-model', inputModalities: ['text'] },
    ]);
    const resolved = await ai.resolveModel('dsh-invest-ai', 'b-model');
    expect(resolved.context?.contextWindow).toBe(128_000);
    expect(resolved.defaultMaxTokens).toBe(8_192);
    expect(ai.providerInfo('dsh-invest-ai')).toEqual({ id: 'dsh-invest-ai', name: 'dsh-invest Token Plan' });
  });

  it('实现宿主注册与派发需要的默认接缝', async () => {
    const ai = adapter(async () => sseResponse([]));
    expect(ai.providerRetryPolicy('dsh-invest-ai')).toBeUndefined();
    expect(ai.imageRequestPricing('dsh-invest-ai', 'a-model')).toBeUndefined();
    expect(ai.imageRequestTarget('dsh-invest-ai', 'a-model', { width: 10, height: 20, bytes: 30 })).toEqual({
      width: 10, height: 20, maxImageBytes: 30, imageTargetBytes: 30,
    });
    const prepared = await ai.prepareCall('dsh-invest-ai', 'a-model');
    expect(prepared.model).toMatchObject({ provider: 'dsh-invest-ai', id: 'a-model' });
    expect(typeof prepared.stream).toBe('function');
  });

  it('把系统/用户/助手工具调用/工具结果折成 Chat Completions', () => {
    const messages = openAiMessages(request());
    expect(messages[0]).toEqual({ role: 'system', content: 'You are a trader.' });
    expect(messages[1]).toEqual({ role: 'user', content: 'hello' });
    expect(messages[2]).toMatchObject({
      role: 'assistant',
      content: 'checking',
      tool_calls: [{ id: 'call_0', type: 'function', function: { name: 'quote', arguments: '{"symbol":"BTC"}' } }],
    });
    expect(messages[3]).toEqual({ role: 'tool', tool_call_id: 'call_0', content: '42' });
    expect(messages).toHaveLength(4);
  });

  it('流式文本:block-start → delta → block-end → usage → finish', async () => {
    const frames = [
      'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"lo"},"finish_reason":"stop"}]}\n\n',
      'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":2,"total_tokens":12}}\n\n',
      'data: [DONE]\n\n',
    ];
    const ai = adapter(async () => sseResponse(frames));
    const chunks = await collect(ai.stream(request()));
    expect(chunks[0]).toEqual({ type: 'block-start', index: 0, blockType: 'text' });
    expect(chunks[1]).toEqual({ type: 'text-delta', index: 0, text: 'Hel' });
    expect(chunks[2]).toEqual({ type: 'text-delta', index: 0, text: 'lo' });
    expect(chunks[3]).toEqual({ type: 'block-end', index: 0, block: { type: 'text', text: 'Hello' } });
    expect(chunks[4]).toMatchObject({ type: 'usage', usage: { inputTokens: 10, outputTokens: 2, totalTokens: 12 } });
    expect(chunks[5]).toEqual({ type: 'finish', reason: { kind: 'stop' } });
    expect(chunks).toHaveLength(6);
  });

  it('工具调用拆分参数,最后给原始 JSON 字符串与 tool-calls 结束', async () => {
    const frames = [
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"quote","arguments":"{\\"a\\":"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"1}"}}]},"finish_reason":"tool_calls"}]}\n\n',
      'data: [DONE]\n\n',
    ];
    const ai = adapter(async () => sseResponse(frames));
    const chunks = await collect(ai.stream(request({ messages: [{ role: 'user', content: [{ type: 'text', text: 'go' }] }] })));
    expect(chunks[0]).toEqual({ type: 'block-start', index: 0, blockType: 'tool-call' });
    expect(chunks[1]).toMatchObject({ type: 'tool-call-delta', index: 0, id: 'call_1', name: 'quote', argumentsDelta: '{"a":' });
    expect(chunks[2]).toMatchObject({ type: 'tool-call-delta', index: 0, id: 'call_1', argumentsDelta: '1}' });
    expect(chunks[3]).toEqual({
      type: 'block-end',
      index: 0,
      block: { type: 'tool-call', id: 'call_1', name: 'quote', arguments: '{"a":1}' },
    });
    expect(chunks[4]).toEqual({ type: 'finish', reason: { kind: 'tool-calls' } });
  });

  it('HTTP 401 结束为 AUTH,并通知 key 失效', async () => {
    const onAuthFailure = vi.fn();
    const onFailure = vi.fn();
    const ai = createAiAdapter({
      models: () => ['m'],
      apiKey: async () => 'sk-test',
      baseUrl: () => 'https://ai.dsh-invest.com',
      defaultContextWindow: 128_000,
      defaultMaxTokens: 8_192,
      fetcher: async () => new Response('{}', { status: 401 }),
      onFailure,
      onAuthFailure,
    });
    const chunks = await collect(ai.stream(request()));
    expect(chunks.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'error', failure: { code: 'AUTH' } } });
    expect(onAuthFailure).toHaveBeenCalled();
    expect(onFailure).toHaveBeenCalledWith('AUTH');
  });

  it('请求体带 model / stream / tools / max_tokens', async () => {
    let body: Record<string, unknown> | undefined;
    const ai = adapter(async (_input, init) => {
      body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return sseResponse(['data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\n', 'data: [DONE]\n\n']);
    });
    await collect(ai.stream(request()));
    expect(body?.['model']).toBe('deepseek-v4-flash');
    expect(body?.['stream']).toBe(true);
    expect(body?.['max_tokens']).toBe(256);
    expect(body?.['temperature']).toBe(0);
    expect(Array.isArray(body?.['tools'])).toBe(true);
    expect(body?.['tool_choice']).toBe('auto');
  });

  it('把宿主 sessionId 作为 x-session-id 透传', async () => {
    let headers: Headers | undefined;
    const ai = adapter(async (_input, init) => {
      headers = new Headers(init?.headers);
      return sseResponse(['data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\n', 'data: [DONE]\n\n']);
    });
    await collect(ai.stream(request({ sessionId: 'session-1' })));
    expect(headers?.get('x-session-id')).toBe('session-1');
  });
});
