// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 有界 JSONL 文件 sink。
 *
 * 观测层是**诊断**,不是业务持久化:写不进去只能记一笔账,绝不能让调用点失败。
 * 所以这里的每一条路径都不抛错 —— 目录建不出来、磁盘满、轮转时文件被别人删掉,
 * 都折成 `writeErrors` 的计数。
 *
 * 写是**串行**的(一条 Promise 链):日志行之间不能互相穿插,轮转也不能在读大小
 * 的同时被另一条写真插进来。这条链同时是 `flush()` 的等待对象。
 * @module dsh-invest/host/observability/sink
 */

import { appendFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import { dirname } from 'node:path';

/** sink 面。 */
export interface JsonlSink {
  /** 当前文件路径。 */
  readonly path: string;
  /** 当前累计的写失败次数。 */
  readonly writeErrors: number;
  /** 排队写一行(自动补换行;超上限时轮转)。 */
  write(line: string): void;
  /** 等已排队的写全部结算。 */
  flush(): Promise<void>;
  /** 停止接收新行,并尽力把队列写完。 */
  dispose(): Promise<void>;
}

/** 构造参数。 */
export interface JsonlSinkOptions {
  /** 目标文件(绝对路径)。 */
  readonly file: string;
  /** 单文件上限,默认 8 MiB。 */
  readonly maxBytes?: number;
}

/** 默认上限 8 MiB。 */
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;

/**
 * 造一个有界 JSONL sink。
 * @param options - 文件路径与上限。
 * @returns sink 面。
 */
export function createJsonlSink(options: JsonlSinkOptions): JsonlSink {
  const file = options.file;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  let queue: Promise<void> = Promise.resolve();
  let prepared = false;
  let broken = false;
  let closed = false;
  let size = 0;
  let errors = 0;

  /** 建目录 + 读现有大小;失败后不再重试(避免每条日志都撞一次同样的错)。 */
  const prepare = async (): Promise<void> => {
    if (prepared) return;
    prepared = true;
    try {
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      try {
        size = (await stat(file)).size;
      } catch {
        size = 0;
      }
    } catch {
      broken = true;
      errors += 1;
    }
  };

  /** 把当前文件挪到 `.1`(旧的 `.1` 直接丢)。 */
  const rotate = async (): Promise<void> => {
    const backup = `${file}.1`;
    try {
      await rm(backup, { force: true });
      await rename(file, backup);
    } catch {
      // 文件可能还没创建;轮转失败也不阻止继续追加。
      errors += 1;
    }
    size = 0;
  };

  /** 追加一行。 */
  const appendOne = async (line: string): Promise<void> => {
    // 只看 broken:dispose 会先置 closed 再 drain 队列,队列里的行仍然要写完。
    if (broken) return;
    await prepare();
    if (broken) return;
    const bytes = Buffer.byteLength(line, 'utf8');
    if (size + bytes > maxBytes) await rotate();
    try {
      await appendFile(file, line, { mode: 0o600 });
      size += bytes;
    } catch {
      errors += 1;
    }
  };

  return {
    path: file,
    get writeErrors() { return errors; },
    write(line: string) {
      if (closed) return;
      const payload = line.endsWith('\n') ? line : `${line}\n`;
      queue = queue.then(() => appendOne(payload)).catch(() => { errors += 1; });
    },
    async flush() {
      try {
        await queue;
      } catch {
        errors += 1;
      }
    },
    async dispose() {
      closed = true;
      await this.flush();
    },
  };
}
