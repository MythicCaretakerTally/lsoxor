// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 二进制出站：`binary: true` 拿原始字节，不把 xls/GBK 当成 JSON。
 */

import { describe, expect, it } from 'vitest';
import { createFetchJson, type FetchImpl } from '../../../src/host/feed/index.ts';

/** 一个可注入的 fetch 替身。 */
function fakeFetch(body: {
  readonly status?: number;
  readonly arrayBuffer?: () => Promise<ArrayBuffer>;
  readonly text?: () => Promise<string>;
  readonly json?: () => Promise<unknown>;
}): FetchImpl {
  return (async () => ({
    status: body.status ?? 200,
    ...(body.arrayBuffer === undefined ? {} : { arrayBuffer: body.arrayBuffer }),
    ...(body.text === undefined ? {} : { text: body.text }),
    json: body.json ?? (async () => ({})),
  })) as unknown as FetchImpl;
}

describe('binary egress', () => {
  it('binary: true 返回 bytes，body 不出现', async () => {
    const bytes = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]);
    const fetchJson = createFetchJson(fakeFetch({
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      text: async () => '{not json}',
      json: async () => ({ wrong: true }),
    }));
    const result = await fetchJson('https://example.test/file.xls', { binary: true });
    expect(result.status).toBe(200);
    expect(result.body).toBeUndefined();
    expect(result.bytes).toEqual(bytes);
  });

  it('没有 arrayBuffer 时退回 text 的 UTF-8 字节（兼容旧替身）', async () => {
    const fetchJson = createFetchJson(fakeFetch({ text: async () => 'hello' }));
    const result = await fetchJson('https://example.test/text', { binary: true });
    expect(new TextDecoder().decode(result.bytes)).toBe('hello');
  });

  it('普通请求仍然解析 JSON，不返回 bytes', async () => {
    const fetchJson = createFetchJson(fakeFetch({
      text: async () => '{"ok":true}',
      json: async () => ({ ok: true }),
      arrayBuffer: async () => new ArrayBuffer(0),
    }));
    const result = await fetchJson('https://example.test/data');
    expect(result.body).toEqual({ ok: true });
    expect(result.bytes).toBeUndefined();
  });
});
