// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { basename, isAbsolute, join, resolve, sep } from 'node:path';

export type SessionPathErrorCode = 'invalid-root' | 'invalid-id' | 'escape';

export class SessionPathError extends Error {
  readonly code: SessionPathErrorCode;

  constructor(code: SessionPathErrorCode, detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'SessionPathError';
    this.code = code;
  }
}

/** 把任意 id 编码成单个安全路径段；encodeURIComponent 是单射的。 */
export function encodePathSegment(value: string): string {
  return encodeURIComponent(value);
}

function idOk(id: string): boolean {
  return id !== '' && !id.includes('/') && !id.includes('\\') && !id.includes('\u0000') && !id.includes('..');
}

/** 会话根；`root` 必须是绝对路径。 */
export function sessionRoot(root: string): string {
  if (!isAbsolute(root)) throw new SessionPathError('invalid-root', root);
  return resolve(root);
}

/**
 * 一个 session 的目录。
 *
 * 全局实盘会话的数据根本身就是 `~/.dsh/invest/live`（以会话 id 命名），再拼一层
 * 就是 `live/live`。根目录已经以这个 id 结尾时直接用它。
 */
export function sessionDirectory(root: string, sessionId: string): string {
  if (!idOk(sessionId)) throw new SessionPathError('invalid-id', sessionId);
  const base = sessionRoot(root);
  if (basename(base) === sessionId) return base;
  const directory = join(base, encodePathSegment(sessionId));
  const prefix = base.endsWith(sep) ? base : base + sep;
  if (!directory.startsWith(prefix)) throw new SessionPathError('escape', directory);
  return directory;
}

/** 一个 session 目录里唯一的日志文件。 */
export function sessionFile(directory: string): string {
  return join(directory, 'session.jsonl');
}
