/**
 * 画布 HTTP 客户端的请求头:工作区路径含中文时必须编成可放进 HTTP 头的值。
 *
 * @module dsh-invest-canvas/tests/client/api
 */

import { describe, expect, it, vi } from 'vitest';
import { listCanvases } from '../../src/client/api.ts';
import { WORKSPACE_HEADER } from '../../src/client/constants.ts';

describe('画布请求头', () => {
  it('工作区含中文时按 enc: 编码', async () => {
    const workspace = '/Users/张三/项目';
    const fetcher = vi.fn(async (_input: string, _init?: RequestInit) => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, data: { canvases: [] } }),
    }));
    await listCanvases(workspace, fetcher as unknown as typeof fetch);
    const init = fetcher.mock.calls[0]?.[1] as RequestInit | undefined;
    expect((init?.headers as Record<string, string>)[WORKSPACE_HEADER]).toBe(`enc:${encodeURIComponent(workspace)}`);
  });

  it('ASCII 工作区保持原样', async () => {
    const fetcher = vi.fn(async (_input: string, _init?: RequestInit) => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, data: { canvases: [] } }),
    }));
    await listCanvases('/tmp/workspace', fetcher as unknown as typeof fetch);
    const init = fetcher.mock.calls[0]?.[1] as RequestInit | undefined;
    expect((init?.headers as Record<string, string>)[WORKSPACE_HEADER]).toBe('/tmp/workspace');
  });
});
