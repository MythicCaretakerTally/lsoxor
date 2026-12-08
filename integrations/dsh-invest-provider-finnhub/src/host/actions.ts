/**
 * 全球公告下载：把 `/global-filings/download` 的二进制写到工作区。
 *
 * 下载是动作不是 dataset：dataset 只回 JSON，二进制要落盘。出站走
 * `ctx.invest.fetchBytes`，与 dataset 同一条被记账的面。
 *
 * @module dsh-invest-provider-finnhub/host/actions
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import type { InvestAction } from 'dsh-invest';
import { resolveKey, type FinnhubAuthOptions } from './auth.ts';
import { endpoint } from './http.ts';

/** 出站字节面的最小形状。 */
export interface FetchBytesLike {
  (url: string, init?: { readonly headers?: Readonly<Record<string, string>> }): Promise<{
    readonly status: number;
    readonly bytes?: Uint8Array;
  }>;
}

const DEFAULT_DIR = '.dsh/invest/filings';
const DOCUMENT_ID = /^[A-Za-z0-9._-]{1,128}$/;

function codedError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

function resolveDir(cwd: string, dir: string): string {
  if (dir.startsWith('/') || dir.startsWith('\\') || /^[A-Za-z]:/.test(dir)) {
    throw codedError('bad-args', 'dir 必须是相对工作区的路径。');
  }
  const target = resolve(cwd, dir);
  const root = resolve(cwd);
  if (target !== root && !target.startsWith(root + sep)) {
    throw codedError('bad-args', 'dir 不能跳出工作区。');
  }
  return target;
}

/**
 * 造下载动作。
 * @param options - 认证面与出站字节面。
 * @returns `finnhub.download_filing`。
 */
export function finnhubDownloadAction(options: {
  readonly auth: FinnhubAuthOptions;
  readonly fetchBytes?: FetchBytesLike;
}): InvestAction {
  return {
    name: 'finnhub.download_filing',
    side: 'host',
    class: 'headless',
    title: '下载 Finnhub 全球公告原文到工作区',
    args: {
      type: 'object',
      properties: {
        documentId: { type: 'string', description: '公告文档 id（全球公告搜索结果的 documents[].documentId）' },
        dir: { type: 'string', description: `相对工作区的目录，缺省 ${DEFAULT_DIR}` },
      },
      required: ['documentId'],
    },
    idempotency: 'pure',
    async run(args, context) {
      const input = (typeof args === 'object' && args !== null ? args : {}) as Record<string, unknown>;
      const documentId = typeof input['documentId'] === 'string' ? input['documentId'].trim() : '';
      if (!DOCUMENT_ID.test(documentId) || documentId.includes('..')) {
        throw codedError('bad-args', 'documentId 形状不对。');
      }
      const cwd = context?.cwd;
      if (cwd === undefined) throw codedError('bad-args', '这个调用没有工作区（cwd 缺席），无法决定落盘位置。');
      const fetchBytes = options.fetchBytes;
      if (fetchBytes === undefined) {
        throw codedError('not-implemented', '这个部署没有提供出站字节面（ctx.invest.fetchBytes）。');
      }
      const key = await resolveKey(options.auth);
      if (key === undefined) throw codedError('data-unavailable', '缺少 FINNHUB_API_KEY。');
      let response: Awaited<ReturnType<FetchBytesLike>>;
      try {
        response = await fetchBytes(
          endpoint('/global-filings/download', { documentId }),
          { headers: { 'X-Finnhub-Token': key } },
        );
      } catch (error) {
        throw codedError('data-unavailable', `公告下载失败：${error instanceof Error ? error.message : String(error)}`);
      }
      if (response.status < 200 || response.status >= 300) {
        throw codedError('data-unavailable', `Finnhub 返回 HTTP ${response.status}。`);
      }
      const bytes = response.bytes;
      if (bytes === undefined || bytes.byteLength === 0) {
        throw codedError('data-unavailable', 'Finnhub 没有返回文件内容。');
      }
      const dir = typeof input['dir'] === 'string' && input['dir'].trim() !== '' ? input['dir'].trim() : DEFAULT_DIR;
      const target = join(resolveDir(cwd, dir), documentId);
      await mkdir(resolveDir(cwd, dir), { recursive: true });
      await writeFile(target, bytes);
      return { path: target, bytes: bytes.byteLength };
    },
  };
}
