// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主 LLM 注册表的 OpenAI Chat Completions adapter。
 *
 * 直接请求 `ai.dsh-invest.com/v1/chat/completions`,不经本机代理。provider 的
 * 模型清单来自登录后的 `/api/user/models`;请求的 key 来自宿主凭据域。
 *
 * 这里的类型是宿主契约的**结构重述**:本包不 value-import `@deepseek-ai/dsh-llm`,
 * 注册表也只按方法形状调用,所以不需要它的基类。
 *
 * @module dsh-invest-ai/host/adapter
 */

import { PROVIDER_NAME } from '../shared/descriptor.ts';

/** 本包只需要的模型形状。 */
export interface AdapterModelInfo {
  readonly provider: string;
  readonly id: string;
  readonly name: string;
  readonly inputModalities?: readonly ('text' | 'image')[];
}

/** 本包只需要的精确模型形状。 */
export interface AdapterResolvedModel extends AdapterModelInfo {
  readonly context?: { readonly contextWindow: number };
  readonly defaultMaxTokens?: number;
}

/** 工具 schema(与宿主同形)。 */
export interface AdapterTool {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
}

/** 内容块的最小形状。 */
interface TextBlock { readonly type: 'text'; readonly text?: string }
interface ImageBlock { readonly type: 'image' }
interface FileBlock { readonly type: 'file' }
interface ReasoningBlock { readonly type: 'reasoning'; readonly text?: string }
interface ToolCallBlock { readonly type: 'tool-call'; readonly id: string; readonly name: string; readonly arguments: string }
type ContentBlock = TextBlock | ImageBlock | FileBlock | ReasoningBlock | ToolCallBlock | { readonly type: string };

/** 请求消息的最小形状。 */
interface RequestMessage {
  readonly role: string;
  readonly content?: readonly ContentBlock[] | string;
  readonly toolCallId?: string;
  readonly isError?: boolean;
}

/** 模型请求(只列 adapter 用到的字段)。 */
export interface AdapterGenerateOptions {
  readonly provider: string;
  readonly model: string;
  readonly messages: readonly RequestMessage[];
  readonly system?: string;
  readonly tools?: readonly AdapterTool[];
  readonly temperature?: number;
  readonly maxTokens?: number;
  readonly stop?: readonly string[];
  readonly signal?: AbortSignal;
  readonly sessionId?: string;
}

/** 流式分片(宿主契约的结构重述)。 */
type StreamChunk =
  | { readonly type: 'block-start'; readonly index: number; readonly blockType: string }
  | { readonly type: 'text-delta'; readonly index: number; readonly text: string }
  | { readonly type: 'reasoning-delta'; readonly index: number; readonly text: string }
  | { readonly type: 'tool-call-delta'; readonly index: number; readonly id: string; readonly name?: string; readonly argumentsDelta: string }
  | { readonly type: 'block-end'; readonly index: number; readonly block: unknown }
  | { readonly type: 'usage'; readonly usage: unknown }
  | { readonly type: 'finish'; readonly reason: unknown };

/** adapter 面。 */
export interface AdapterImageLike {
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
}

/** 宿主图片请求目标。 */
export interface AdapterImageTarget {
  readonly width: number;
  readonly height: number;
  readonly maxImageBytes: number;
  readonly imageTargetBytes: number;
}

/** 一次精确调用的准备结果。 */
export interface AdapterPreparedCall {
  readonly model: AdapterResolvedModel;
  stream(options: AdapterGenerateOptions): AsyncIterable<StreamChunk>;
}

/** adapter 面。 */
export interface AiAdapter {
  providerInfo(provider: string): { readonly id: string; readonly name: string };
  /** 宿主的重试策略;返回 undefined 用默认值。 */
  providerRetryPolicy(provider: string): unknown;
  listModels(provider: string): Promise<readonly AdapterModelInfo[]>;
  resolveModel(provider: string, model: string, signal?: AbortSignal): Promise<AdapterResolvedModel>;
  prepareCall(provider: string, model: string, signal?: AbortSignal): Promise<AdapterPreparedCall>;
  imageRequestPricing(provider: string, model: string): unknown;
  imageRequestTarget(provider: string, model: string, image: AdapterImageLike): AdapterImageTarget;
  stream(options: AdapterGenerateOptions): AsyncIterable<StreamChunk>;
}

/** 出站 fetch(测试注入)。 */
export type AdapterFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** adapter 依赖。 */
export interface AdapterOptions {
  readonly models: () => readonly string[];
  readonly apiKey: () => Promise<string | undefined>;
  readonly baseUrl: () => string;
  readonly defaultContextWindow: number;
  readonly defaultMaxTokens: number;
  readonly fetcher?: AdapterFetch;
  readonly onFailure?: (code: string) => void;
  readonly onSuccess?: () => void;
  readonly onAuthFailure?: () => void;
  readonly warn?: (message: string) => void;
}

/** 一次流里累计的块。 */
interface OpenBlock {
  readonly index: number;
  readonly type: 'text' | 'reasoning' | 'tool-call';
  text: string;
  id?: string;
  name?: string;
  args: string;
}

/** 文本内容拼接:只取 text;图片/文件用占位符,避免把结构化块丢成空串。 */
function contentText(content: readonly ContentBlock[] | string | undefined): string {
  if (content === undefined) return '';
  if (typeof content === 'string') return content;
  const parts: string[] = [];
  for (const block of content) {
    if (block.type === 'text' && typeof (block as TextBlock).text === 'string') {
      parts.push((block as TextBlock).text as string);
    } else if (block.type === 'image') {
      parts.push('[image]');
    } else if (block.type === 'file') {
      parts.push('[file]');
    }
  }
  return parts.join('\n');
}

/** OpenAI 消息。 */
type OpenAiMessage =
  | { readonly role: 'system'; readonly content: string }
  | { readonly role: 'user'; readonly content: string }
  | {
    readonly role: 'assistant';
    readonly content?: string;
    readonly tool_calls?: readonly {
      readonly id: string;
      readonly type: 'function';
      readonly function: { readonly name: string; readonly arguments: string };
    }[];
  }
  | { readonly role: 'tool'; readonly tool_call_id: string; readonly content: string };

/** 把宿主消息折成 OpenAI messages。 */
export function openAiMessages(options: AdapterGenerateOptions): OpenAiMessage[] {
  const out: OpenAiMessage[] = [];
  if (options.system !== undefined && options.system !== '') {
    out.push({ role: 'system', content: options.system });
  }
  for (const message of options.messages) {
    if (message.role === 'system') {
      const text = contentText(message.content);
      if (text !== '') out.push({ role: 'system', content: text });
      continue;
    }
    if (message.role === 'developer') continue;
    if (message.role === 'user') {
      out.push({ role: 'user', content: contentText(message.content) });
      continue;
    }
    if (message.role === 'tool') {
      out.push({
        role: 'tool',
        tool_call_id: String(message.toolCallId ?? ''),
        content: `${message.isError === true ? '[error] ' : ''}${contentText(message.content)}`,
      });
      continue;
    }
    if (message.role !== 'assistant') continue;
    const content = Array.isArray(message.content) ? message.content : [];
    const text = contentText(content);
    const calls = content.flatMap((block) => block.type === 'tool-call'
      ? [{
        id: String((block as ToolCallBlock).id),
        type: 'function' as const,
        function: {
          name: String((block as ToolCallBlock).name),
          arguments: String((block as ToolCallBlock).arguments ?? ''),
        },
      }]
      : []);
    if (text === '' && calls.length === 0) continue;
    out.push({
      role: 'assistant',
      ...(text === '' ? {} : { content: text }),
      ...(calls.length === 0 ? {} : { tool_calls: calls }),
    });
  }
  return out;
}

/** 造一个 adapter。 */
export function createAiAdapter(options: AdapterOptions): AiAdapter {
  const warn = options.warn ?? (() => undefined);
  const fetcher: AdapterFetch = options.fetcher ?? ((input, init) => fetch(input, init));

  const record = (code: string): void => {
    try {
      options.onFailure?.(code);
    } catch {
      /* 观测失败不影响流 */
    }
  };

  const failure = (code: string, message: string): StreamChunk => ({
    type: 'finish',
    reason: { kind: 'error', failure: { code, message } },
  });

  return {
    providerInfo(provider) {
      return { id: provider, name: PROVIDER_NAME };
    },
    providerRetryPolicy() {
      return undefined;
    },
    async prepareCall(provider, model, signal) {
      return {
        model: await this.resolveModel(provider, model, signal),
        stream: (options) => this.stream(options),
      };
    },
    imageRequestPricing() {
      return undefined;
    },
    imageRequestTarget(_provider, _model, image) {
      return {
        width: image.width,
        height: image.height,
        maxImageBytes: image.bytes,
        imageTargetBytes: image.bytes,
      };
    },
    async listModels(provider) {
      return options.models().map((id) => ({
        provider,
        id,
        name: id,
        inputModalities: ['text'] as const,
      }));
    },
    async resolveModel(provider, model) {
      return {
        provider,
        id: model,
        name: model,
        inputModalities: ['text'],
        context: { contextWindow: options.defaultContextWindow },
        defaultMaxTokens: options.defaultMaxTokens,
      };
    },
    async *stream(request) {
      const apiKey = await options.apiKey();
      if (apiKey === undefined || apiKey === '') {
        record('auth');
        yield failure('auth', 'Token Plan 还没有可用的模型密钥');
        return;
      }
      const body: Record<string, unknown> = {
        model: request.model,
        messages: openAiMessages(request),
        stream: true,
        stream_options: { include_usage: true },
        ...(request.tools === undefined || request.tools.length === 0
          ? {}
          : {
            tools: request.tools.map((tool) => ({
              type: 'function',
              function: {
                name: tool.name,
                description: tool.description,
                parameters: tool.parameters,
              },
            })),
            tool_choice: 'auto',
          }),
        ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
        ...(request.maxTokens === undefined ? {} : { max_tokens: request.maxTokens }),
        ...(request.stop === undefined || request.stop.length === 0 ? {} : { stop: request.stop }),
      };
      let response: Response;
      try {
        response = await fetcher(`${options.baseUrl().replace(/\/+$/, '')}/v1/chat/completions`, {
          method: 'POST',
          headers: {
            accept: 'text/event-stream',
            'content-type': 'application/json',
            authorization: `Bearer ${apiKey}`,
            'user-agent': 'dsh-invest-ai/0.1',
            ...(request.sessionId === undefined || request.sessionId === ''
              ? {}
              : { 'x-session-id': request.sessionId }),
          },
          body: JSON.stringify(body),
          ...(request.signal === undefined ? {} : { signal: request.signal }),
        });
      } catch (error) {
        if (request.signal?.aborted === true) {
          yield {
            type: 'finish',
            reason: { kind: 'aborted', failure: { code: 'ABORTED', message: 'aborted' } },
          };
          return;
        }
        const code = error instanceof Error && error.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK';
        record(code);
        yield failure(code, '无法连接 ai.dsh-invest.com');
        return;
      }
      if (!response.ok) {
        const code = await failureCodeOf(response);
        if (code === 'AUTH') options.onAuthFailure?.();
        record(code);
        yield failure(code, `模型请求失败(HTTP ${String(response.status)})`);
        return;
      }
      if (response.body === null) {
        record('EMPTY_RESPONSE');
        yield failure('EMPTY_RESPONSE', '模型请求没有响应体');
        return;
      }

      const blocks: OpenBlock[] = [];
      let nextIndex = 0;
      let finishReason: string | undefined;
      let usage: unknown;
      let sawDone = false;
      let inBandError: string | undefined;

      const startBlock = (type: OpenBlock['type']): OpenBlock => {
        const block: OpenBlock = { index: nextIndex++, type, text: '', args: '', ...(type === 'tool-call' ? { id: '', name: '' } : {}) };
        blocks.push(block);
        return block;
      };

      try {
        for await (const data of sseData(response.body)) {
          if (data === '[DONE]') { sawDone = true; break; }
          let parsed: unknown;
          try {
            parsed = JSON.parse(data);
          } catch {
            record('MALFORMED_RESPONSE');
            yield failure('MALFORMED_RESPONSE', '模型返回了无法解析的流');
            return;
          }
          const recordValue = asRecord(parsed);
          const error = asRecord(recordValue?.['error']);
          if (error !== null) {
            inBandError = textOf(error['message']) ?? textOf(error['code']) ?? 'upstream-error';
            break;
          }
          if (recordValue?.['usage'] !== undefined) usage = recordValue['usage'];
          const choices = recordValue?.['choices'];
          if (!Array.isArray(choices) || choices.length === 0) continue;
          const choice = asRecord(choices[0]);
          if (choice === null) continue;
          if (typeof choice['finish_reason'] === 'string') finishReason = choice['finish_reason'];
          const delta = asRecord(choice['delta']);
          if (delta === null) continue;

          const reasoning = typeof delta['reasoning_content'] === 'string' ? delta['reasoning_content'] : '';
          if (reasoning !== '') {
            let block = blocks.find((one) => one.type === 'reasoning');
            if (block === undefined) {
              block = startBlock('reasoning');
              yield { type: 'block-start', index: block.index, blockType: 'reasoning' };
            }
            block.text += reasoning;
            yield { type: 'reasoning-delta', index: block.index, text: reasoning };
          }

          const content = typeof delta['content'] === 'string' ? delta['content'] : '';
          if (content !== '') {
            let block = blocks.find((one) => one.type === 'text');
            if (block === undefined) {
              block = startBlock('text');
              yield { type: 'block-start', index: block.index, blockType: 'text' };
            }
            block.text += content;
            yield { type: 'text-delta', index: block.index, text: content };
          }

          const toolCalls = delta['tool_calls'];
          if (Array.isArray(toolCalls)) {
            for (const raw of toolCalls) {
              const call = asRecord(raw);
              if (call === null) continue;
              const key = typeof call['index'] === 'number' ? call['index'] : 0;
              // 用 OpenAI 的 tool_call index 找同一条:按 tool-call 块的出现顺序映射。
              const toolBlocks = blocks.filter((one) => one.type === 'tool-call');
              let block = toolBlocks[key];
              const fn = asRecord(call['function']);
              const id = textOf(call['id']);
              const name = textOf(fn?.['name']);
              const args = typeof fn?.['arguments'] === 'string' ? fn['arguments'] : '';
              if (block === undefined) {
                block = startBlock('tool-call');
                block.id = id ?? `call_${String(key)}`;
                block.name = name ?? '';
                block.args = args;
                yield { type: 'block-start', index: block.index, blockType: 'tool-call' };
                yield { type: 'tool-call-delta', index: block.index, id: block.id, ...(block.name === '' ? {} : { name: block.name }), argumentsDelta: args };
              } else {
                if (id !== undefined) block.id = id;
                if (name !== undefined) block.name = name;
                block.args += args;
                yield { type: 'tool-call-delta', index: block.index, id: block.id ?? `call_${String(key)}`, ...(name === undefined ? {} : { name }), argumentsDelta: args };
              }
            }
          }
        }
      } catch (error) {
        if (request.signal?.aborted === true) {
          yield { type: 'finish', reason: { kind: 'aborted', failure: { code: 'ABORTED', message: 'aborted' } } };
          return;
        }
        record('STREAM_CLOSED');
        yield failure('STREAM_CLOSED', error instanceof Error ? error.message : '模型流中断');
        return;
      }

      if (inBandError !== undefined) {
        record('SERVER');
        yield failure('SERVER', inBandError);
        return;
      }
      if (!sawDone && finishReason === undefined) {
        record('STREAM_CLOSED');
        yield failure('STREAM_CLOSED', '模型流在结束标记前关闭');
        return;
      }

      // 关闭所有打开的块,顺序按首次出现。
      for (const block of blocks) {
        if (block.type === 'text') {
          yield { type: 'block-end', index: block.index, block: { type: 'text', text: block.text } };
        } else if (block.type === 'reasoning') {
          yield { type: 'block-end', index: block.index, block: { type: 'reasoning', text: block.text } };
        } else {
          yield {
            type: 'block-end',
            index: block.index,
            block: { type: 'tool-call', id: block.id ?? 'call_0', name: block.name ?? '', arguments: block.args },
          };
        }
      }
      const mappedUsage = usageOf(usage);
      if (mappedUsage !== undefined) yield { type: 'usage', usage: mappedUsage };
      if (blocks.length === 0) {
        record('EMPTY_RESPONSE');
        yield failure('EMPTY_RESPONSE', '模型返回了空响应');
        return;
      }
      try {
        options.onSuccess?.();
      } catch {
        /* 观测失败不影响流 */
      }
      yield {
        type: 'finish',
        reason: finishKind(finishReason, blocks.some((one) => one.type === 'tool-call')),
      };
      if (finishReason === undefined) warn('模型流没有 finish_reason,按 stop 收尾');
    },
  };
}

/** 把未知值收窄成普通对象。 */
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/** 非空字符串。 */
function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** HTTP 失败 → 稳定码。 */
async function failureCodeOf(response: Response): Promise<string> {
  if (response.status === 401 || response.status === 403) return 'AUTH';
  if (response.status === 402) return 'ACCOUNT_QUOTA';
  if (response.status === 429) return 'RATE_LIMIT';
  if (response.status === 400 || response.status === 413 || response.status === 422) return 'INVALID_REQUEST';
  if (response.status >= 500) return 'SERVER';
  return `HTTP_${String(response.status)}`;
}

/** finish_reason → 宿主结束原因。 */
function finishKind(reason: string | undefined, hasToolCalls: boolean): unknown {
  if (reason === 'length') return { kind: 'max-tokens' };
  if (reason === 'tool_calls' || reason === 'function_call') return { kind: 'tool-calls' };
  if (hasToolCalls) return { kind: 'tool-calls' };
  return { kind: 'stop' };
}

/** usage → 宿主的 disjoint token 计数。 */
function usageOf(raw: unknown): unknown {
  const record = asRecord(raw);
  if (record === null) return undefined;
  const prompt = typeof record['prompt_tokens'] === 'number' ? record['prompt_tokens'] : undefined;
  const completion = typeof record['completion_tokens'] === 'number' ? record['completion_tokens'] : undefined;
  if (prompt === undefined && completion === undefined) return undefined;
  const promptDetails = asRecord(record['prompt_tokens_details']);
  const cached = typeof promptDetails?.['cached_tokens'] === 'number'
    ? promptDetails['cached_tokens']
    : typeof record['prompt_cache_hit_tokens'] === 'number' ? record['prompt_cache_hit_tokens'] : 0;
  const completionDetails = asRecord(record['completion_tokens_details']);
  const reasoning = typeof completionDetails?.['reasoning_tokens'] === 'number'
    ? completionDetails['reasoning_tokens']
    : undefined;
  const total = typeof record['total_tokens'] === 'number' ? record['total_tokens'] : undefined;
  return {
    inputTokens: Math.max(0, (prompt ?? 0) - cached),
    outputTokens: completion ?? 0,
    ...(total === undefined ? {} : { totalTokens: total }),
    ...(cached > 0 ? { cacheReadTokens: cached } : {}),
    ...(reasoning === undefined ? {} : { reasoningTokens: reasoning }),
  };
}

/** 从 fetch 的 body 里逐条读 SSE `data:`。 */
async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      buffer = buffer.replace(/\r\n/g, '\n');
      let index: number;
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        const data = frame
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n');
        if (data !== '') yield data;
      }
    }
    buffer += decoder.decode();
    buffer = buffer.replace(/\r\n/g, '\n');
    if (buffer.trim() !== '') {
      const data = buffer
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n');
      if (data !== '') yield data;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* 已被取消 */
    }
  }
}
