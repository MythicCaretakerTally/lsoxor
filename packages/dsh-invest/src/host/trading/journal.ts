// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Executor Session 目录的 journal profile。
 *
 * `events` 是 append-only JSONL；`transactions` / `positions` 是
 * 人读 CSV(订单行重写、持仓快照追加)。两种写都经过 `FileStore` 的 fsync/原子
 * 替换,所以订单门仍把它当成发单前的屏障。
 *
 * @module dsh-invest/host/trading/journal
 */

import type { FileStore } from './file-store.ts';
import { createOrderLedger, type OrderLedger } from './order-ledger.ts';
import { createPositionLedger, type PositionLedger, type PositionSnapshot } from './position-ledger.ts';

/** 三类事实流水。 */
export type JournalKind = 'events' | 'transactions' | 'positions';

/** 快照名字。 */
export type SnapshotName = 'checkpoint.json' | 'result.json';

/** 一次读的结果。 */
export interface JournalRead {
  readonly records: Array<Record<string, unknown>>;
  readonly lastSeq: number;
  /** 最后一行是不完整 JSON 且文件没有换行结尾。 */
  readonly badTail: boolean;
}

/** Executor Session journal。 */
export interface ExecutorSessionJournal {
  /** 建齐 journal 文件(events 空文件 + 两张 CSV 表头)。 */
  initialize(): Promise<void>;
  /** 追加一条事实；transactions/positions 走 CSV 台账，其余走 JSONL。 */
  append(kind: JournalKind, record: Record<string, unknown>): Promise<number>;
  /** 写一次 position.csv 快照(持仓 + Cash)。 */
  snapshotPositions(snapshot: PositionSnapshot): Promise<number>;
  /** 读 position.csv 的持仓快照(权益由调用方按当时价格重算)。 */
  readPositionSnapshots(): Promise<readonly PositionSnapshot[]>;
  /** 读一段；坏尾行容忍，中间损坏抛错。 */
  read(kind: JournalKind, fromSeq?: number, limit?: number): Promise<JournalRead>;
  /** 原子替换 checkpoint/result。 */
  replaceSnapshot(name: SnapshotName, value: unknown): Promise<void>;
  /** 读快照；不存在时 undefined。 */
  readSnapshot(name: SnapshotName): Promise<unknown | undefined>;
  /** 写人读日志；不分配 seq。 */
  log(line: string): Promise<void>;
  /** 当前最后序号（不存在时 0）。 */
  lastSeq(kind: JournalKind): Promise<number>;
}

/** 构造参数。 */
export interface ExecutorSessionJournalOptions {
  readonly store: FileStore;
  readonly executorSessionId: string;
  /** 相对 store 根目录的 Executor Session 目录；缺省 `sessions/<executorSessionId>`。 */
  readonly dir?: string;
  /** 回测没有账户；paper/testnet/live 用来给合成 fill 带 accountId。 */
  readonly accountId?: string;
  readonly now?: () => number;
}

/** 取错误码。 */
function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

/** 一行 JSON 解析成对象；非对象视为坏行。 */
function objectOf(line: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(line);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? value as Record<string, unknown>
      : undefined;
  } catch {
    return undefined;
  }
}

/** 从一行里读 seq。 */
function seqOf(record: Record<string, unknown>): number | undefined {
  return typeof record.seq === 'number' && Number.isSafeInteger(record.seq) ? record.seq : undefined;
}

/**
 * 造一个 Executor Session journal。
 * @param options - store/executorSessionId/时钟。
 * @returns journal。
 */
export function createExecutorSessionJournal(options: ExecutorSessionJournalOptions): ExecutorSessionJournal {
  const { store, executorSessionId } = options;
  const now = options.now ?? (() => Date.now());
  const base = options.dir ?? `sessions/${executorSessionId}`;
  const seqs = new Map<JournalKind, number>();
  let queue: Promise<unknown> = Promise.resolve();
  const orders: OrderLedger = createOrderLedger({
    store,
    path: `${base}/transaction.csv`,
    executorSessionId,
    ...(options.accountId === undefined ? {} : { accountId: options.accountId }),
  });
  const positions: PositionLedger = createPositionLedger({
    store,
    path: `${base}/position.csv`,
  });

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const next = queue.then(task);
    queue = next.then(() => undefined, () => undefined);
    return next;
  };

  const pathOf = (kind: JournalKind): string => `${base}/${kind}.jsonl`;

  /** 读文件；不存在当空。 */
  async function textOf(path: string): Promise<string | undefined> {
    try {
      return await store.readText(path);
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return undefined;
      throw error;
    }
  }

  /** 解析一整份 JSONL journal；返回记录、最后 seq、坏尾标记。 */
  function parse(text: string): JournalRead {
    const lines = text.split('\n');
    const ended = text.endsWith('\n');
    if (ended) lines.pop();
    const records: Array<Record<string, unknown>> = [];
    let badTail = false;
    let lastSeq = 0;
    lines.forEach((line, index) => {
      if (line.trim() === '') return;
      const record = objectOf(line);
      if (record === undefined) {
        const isTail = index === lines.length - 1 && !ended;
        if (isTail) {
          badTail = true;
          return;
        }
        throw new Error(`journal corrupt at line ${index + 1}`);
      }
      records.push(record);
      const seq = seqOf(record);
      if (seq !== undefined && seq > lastSeq) lastSeq = seq;
    });
    return { records, lastSeq, badTail };
  }

  /** 惰性拿到某类 JSONL journal 的当前 seq。 */
  async function ensureSeq(kind: JournalKind): Promise<number> {
    const cached = seqs.get(kind);
    if (cached !== undefined) return cached;
    const text = await textOf(pathOf(kind));
    const last = text === undefined ? 0 : parse(text).lastSeq;
    seqs.set(kind, last);
    return last;
  }

  /** 一次 append 的事件时间:fill 的 K 线时刻优先,intent 用落盘时刻。 */
  function eventAt(record: Record<string, unknown>): number {
    for (const key of ['fill', 'intent'] as const) {
      const nested = typeof record[key] === 'object' && record[key] !== null
        ? (record[key] as Record<string, unknown>)['at']
        : undefined;
      if (typeof nested === 'number' && Number.isFinite(nested) && nested > 0) return nested;
    }
    return now();
  }

  return {
    initialize() {
      return enqueue(async () => {
        if (await textOf(pathOf('events')) === undefined) await store.append(pathOf('events'), '');
        await orders.initialize();
        await positions.initialize();
      });
    },

    append(kind, record) {
      if (kind === 'transactions') {
        return enqueue(async () => {
          const seq = await orders.apply(record, eventAt(record));
          seqs.set(kind, seq);
          return seq;
        });
      }
      if (kind === 'positions') {
        return enqueue(async () => {
          const raw = record['positions'];
          const snapshot: PositionSnapshot = {
            at: typeof record['at'] === 'number' && Number.isFinite(record['at']) ? record['at'] : now(),
            cash: typeof record['cash'] === 'number' && Number.isFinite(record['cash']) ? record['cash'] : 0,
            positions: Array.isArray(raw) ? raw as PositionSnapshot['positions'] : [],
          };
          const seq = await positions.append(snapshot);
          seqs.set(kind, seq);
          return seq;
        });
      }
      return enqueue(async () => {
        const seq = (await ensureSeq(kind)) + 1;
        const line = `${JSON.stringify({ ...record, seq, at: now(), executorSessionId })}\n`;
        await store.append(pathOf(kind), line);
        seqs.set(kind, seq);
        return seq;
      });
    },

    snapshotPositions(snapshot) {
      return enqueue(async () => {
        const seq = await positions.append(snapshot);
        seqs.set('positions', seq);
        return seq;
      });
    },

    readPositionSnapshots() {
      return enqueue(async () => positions.readSnapshots());
    },

    read(kind, fromSeq = 0, limit) {
      if (kind === 'transactions') {
        return enqueue(async () => {
          const next = await orders.readTransactions();
          const filtered = next.records.filter((record) => (seqOf(record) ?? 0) >= fromSeq);
          return {
            records: limit === undefined ? filtered : filtered.slice(0, limit),
            lastSeq: next.lastSeq,
            badTail: false,
          };
        });
      }
      if (kind === 'positions') {
        return enqueue(async () => {
          const equity = await positions.readEquity();
          const records = equity.map((point, index) => ({ ...point, type: 'equity', seq: index + 1, executorSessionId }));
          const filtered = records.filter((record) => (seqOf(record) ?? 0) >= fromSeq);
          return {
            records: limit === undefined ? filtered : filtered.slice(0, limit),
            lastSeq: records.length,
            badTail: false,
          };
        });
      }
      return enqueue(async () => {
        const text = await textOf(pathOf(kind));
        if (text === undefined) return { records: [], lastSeq: 0, badTail: false };
        const parsed = parse(text);
        const filtered = parsed.records.filter((record) => (seqOf(record) ?? 0) >= fromSeq);
        return {
          records: limit === undefined ? filtered : filtered.slice(0, limit),
          lastSeq: parsed.lastSeq,
          badTail: parsed.badTail,
        };
      });
    },

    async replaceSnapshot(name, value) {
      await store.replace(`${base}/${name}`, `${JSON.stringify(value, null, 2)}\n`);
    },

    async readSnapshot(name) {
      const text = await textOf(`${base}/${name}`);
      if (text === undefined) return undefined;
      return JSON.parse(text) as unknown;
    },

    log(line) {
      return store.append(`${base}/session.log`, `${line}\n`);
    },

    async lastSeq(kind) {
      if (kind === 'transactions') return orders.lastSeq();
      if (kind === 'positions') return positions.lastSeq();
      return ensureSeq(kind);
    },
  };
}