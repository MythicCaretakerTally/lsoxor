// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 研报 PDF 下载：把 `pdf.dfcfw.com` 的 `H3_<infoCode>_1.pdf` 落到工作区。
 *
 * 下载是**动作**不是 dataset：dataset 只返回 JSON，而且有 512KB 上限；PDF 是二进制、
 * 要写盘。出站走 `ctx.invest.fetchBytes`（与 dataset 同一条被记账的面），不自己
 * `fetch` —— 绕过它就没有代理、限速与计量。
 *
 * @module dsh-invest-provider-eastmoney/host/actions
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import type { InvestAction } from 'dsh-invest';

/** 研报 PDF 的 H3 模板（个股与行业研报共用）。 */
export const RESEARCH_PDF_URL = (infoCode: string): string =>
  `https://pdf.dfcfw.com/pdf/H3_${infoCode}_1.pdf`;

/** 只认 `pdf.dfcfw.com` 的地址：其它域名不接下（这个动作只服务东财研报）。 */
const PDF_ORIGIN = 'https://pdf.dfcfw.com/';

/** `infoCode` 的形状（`AP202611281832128778` 这种）；也用来挡目录穿越。 */
const INFO_CODE = /^[A-Za-z0-9_-]{6,64}$/;

/** 缺省的落盘目录（相对工作区）。 */
const DEFAULT_DIR = '.dsh/invest/reports';

/** 出站字节面的最小形状（与 `ctx.invest.fetchBytes` 同形）。 */
export interface FetchBytesSeam {
  (url: string, init?: { readonly headers?: Readonly<Record<string, string>> }): Promise<{
    readonly status: number;
    readonly bytes?: Uint8Array;
  }>;
}

/** 动作依赖：出站字节面可能缺席（老核心），缺席时动作报 `not-implemented`。 */
export interface ResearchPdfSeams {
  fetchBytes?: FetchBytesSeam;
}

/** 带合法动作错误码的异常：代理按 `code` 翻译，没有码才归 `script-error`。 */
function codedError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

/** 对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 非空字符串。 */
function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** `%PDF` 魔数。 */
function isPdf(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50
    && bytes[2] === 0x44 && bytes[3] === 0x46;
}

/**
 * 把 `dir` 收成工作区内的绝对路径。
 *
 * 只接受相对路径，且解析后必须仍在 `cwd` 之下 —— 两个判断缺一不可：绝对路径会
 * 直接跳过 `cwd`，`..` 会在 `resolve` 之后才露出来。
 * @param cwd - 工作区绝对路径。
 * @param dir - 调用方给的目录（相对）。
 * @returns 绝对路径。
 */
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
 * 造「下载研报 PDF」动作。
 * @param seams - 出站字节面。
 * @returns 一条宿主动作。
 */
export function researchPdfAction(seams: ResearchPdfSeams): InvestAction {
  return {
    name: 'research.download_pdf',
    side: 'host',
    class: 'headless',
    title: '下载东财研报 PDF 到工作区',
    args: {
      type: 'object',
      properties: {
        infoCode: { type: 'string', description: '研报条目的 id（个股/行业研报 dataset 的 items[].id）' },
        url: { type: 'string', description: '完整 PDF 地址；只接受 pdf.dfcfw.com（与 infoCode 二选一）' },
        dir: { type: 'string', description: `相对工作区的目录，缺省 ${DEFAULT_DIR}` },
      },
      required: [],
    },
    idempotency: 'pure',
    async run(args, context) {
      const input = recordOf(args) ?? {};
      const infoCode = textOf(input['infoCode']);
      const rawUrl = textOf(input['url']);
      const dir = textOf(input['dir']) ?? DEFAULT_DIR;
      const cwd = context?.cwd;
      if (cwd === undefined) {
        throw codedError('bad-args', '这个调用没有工作区（cwd 缺席），无法决定落盘位置。');
      }
      if (infoCode === undefined && rawUrl === undefined) {
        throw codedError('bad-args', 'infoCode 与 url 至少给一个。');
      }
      if (infoCode !== undefined && !INFO_CODE.test(infoCode)) {
        throw codedError('bad-args', `infoCode 形状不对：${infoCode}`);
      }
      const url = rawUrl ?? RESEARCH_PDF_URL(infoCode as string);
      if (!url.startsWith(PDF_ORIGIN)) {
        throw codedError('bad-args', `只接受 ${PDF_ORIGIN} 下的地址。`);
      }
      const fetchBytes = seams.fetchBytes;
      if (fetchBytes === undefined) {
        throw codedError('not-implemented', '这个部署没有提供出站字节面（ctx.invest.fetchBytes）。');
      }
      const filename = infoCode === undefined
        ? basename(new URL(url).pathname)
        : `H3_${infoCode}_1.pdf`;
      const target = join(resolveDir(cwd, dir), filename);
      let response: Awaited<ReturnType<FetchBytesSeam>>;
      try {
        response = await fetchBytes(url, {
          headers: { 'user-agent': 'Mozilla/5.0', referer: 'https://data.eastmoney.com/' },
        });
      } catch (error) {
        throw codedError('data-unavailable',
          `研报 PDF 下载失败：${error instanceof Error ? error.message : String(error)}`);
      }
      if (response.status !== 200) {
        throw codedError('data-unavailable', `研报 PDF 返回 HTTP ${String(response.status)}。`);
      }
      const bytes = response.bytes;
      if (bytes === undefined || bytes.byteLength === 0) {
        throw codedError('data-unavailable', '研报 PDF 返回了空响应。');
      }
      if (!isPdf(bytes)) {
        throw codedError('data-unavailable', '返回内容不是 PDF（可能是错误页）。');
      }
      await mkdir(resolveDir(cwd, dir), { recursive: true });
      await writeFile(target, bytes);
      return { file: target, bytes: bytes.byteLength, url, ...(infoCode === undefined ? {} : { infoCode }) };
    },
  };
}
