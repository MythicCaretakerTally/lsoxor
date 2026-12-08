// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 控制面的请求/响应切面。
 *
 * 按宿主 `HttpRequestLike` / `HttpResponseLike` 的形状**结构重述**（`on?` 可选、
 * `statusCode` + `setHeader` + `end`），而不是 import `src/index.ts` 的私有类型——
 * 那份类型在 host 入口里，湖不应该反过来依赖它。
 *
 * @module dsh-invest/host/lake/http
 */

/** 请求（宿主形状的子集）。 */
export interface HttpRequestLike {
  readonly method?: string;
  readonly url?: string;
  on?(event: 'data' | 'end' | 'error', listener: (chunk?: unknown) => void): void;
}

/** 响应（宿主形状的子集）。 */
export interface HttpResponseLike {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

/** 读请求体（上限由调用方给）。 */
export async function readBody(req: HttpRequestLike, limitBytes: number): Promise<string | undefined> {
  if (req.on === undefined) return '';
  return new Promise<string | undefined>((resolve) => {
    let size = 0;
    const chunks: Buffer[] = [];
    let done = false;
    const finish = (value: string | undefined): void => {
      if (done) return;
      done = true;
      resolve(value);
    };
    req.on?.('data', (chunk) => {
      // 按字节累积、最后一次性解码：多字节 UTF-8 被切在 chunk 边界时，
      // 逐 chunk 的 String() 会把中文拆成两个替换字符。
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk ?? ''), 'utf8');
      size += buffer.length;
      if (size > limitBytes) { finish(undefined); return; }
      chunks.push(buffer);
    });
    req.on?.('end', () => finish(Buffer.concat(chunks).toString('utf8')));
    req.on?.('error', () => finish(''));
  });
}

/** 发一个 JSON 响应。 */
export function sendJson(res: HttpResponseLike, status: number, value: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(value));
}

/** 发一个错误（扁平信封，与既有 `/dsh-invest/*` 一致）。 */
export function sendError(res: HttpResponseLike, status: number, code: string, message: string): void {
  sendJson(res, status, { code, message });
}
