// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 测试用的内存 domain:同步读、单条写链、CAS 在 update 的变换里。
 *
 * 它只实现服务真正用到的那几个方法;`Domain<ScheduleDomain>` 由测试在边界上断言。
 */

import { DomainError } from '@deepseek-ai/dsh-storage-domain';

interface Entry {
  readonly value: unknown;
}

/** 一个共享写链的内存表。 */
class Table {
  readonly records = new Map<string, Entry>();
  private chain: Promise<unknown> = Promise.resolve();
  private closed = false;

  constructor(private readonly label: string) {}

  get(key: string): unknown {
    this.assertOpen();
    return this.records.get(key)?.value;
  }

  entries(): IterableIterator<[string, unknown]> {
    this.assertOpen();
    return [...this.records.entries()].map(([key, entry]) => [key, entry.value] as [string, unknown])[Symbol.iterator]();
  }

  keys(): IterableIterator<string> {
    this.assertOpen();
    return [...this.records.keys()][Symbol.iterator]();
  }

  get size(): number {
    this.assertOpen();
    return this.records.size;
  }

  put(key: string, value: unknown): Promise<void> {
    return this.enqueue(async () => {
      this.records.set(key, { value });
    });
  }

  delete(key: string): Promise<boolean> {
    return this.enqueue(async () => this.records.delete(key));
  }

  deleteMany(keys: readonly string[]): Promise<number> {
    return this.enqueue(async () => {
      let removed = 0;
      for (const key of keys) if (this.records.delete(key)) removed += 1;
      return removed;
    });
  }

  update<T>(key: string, fn: (current: unknown) => unknown): Promise<T> {
    return this.enqueue(async () => {
      const entry = this.records.get(key);
      if (entry === undefined) {
        throw new DomainError('missing-key', `domain 'dsh_invest_schedule' table '${this.label}' has no record '${key}' to update`);
      }
      const next = fn(entry.value);
      this.records.set(key, { value: next });
      return next as T;
    });
  }

  close(): void {
    this.closed = true;
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = this.chain.then(job);
    this.chain = run.then(() => undefined, () => undefined);
    return run;
  }

  private assertOpen(): void {
    if (this.closed) throw new DomainError('closed', 'domain is closed');
  }
}

/** 一个三表 domain。 */
export class FakeDomain {
  readonly name = 'dsh_invest_schedule';
  readonly tables = {
    tasks: new Table('tasks'),
    runs: new Table('runs'),
    hits: new Table('hits'),
    alerts: new Table('alerts'),
    price_hits: new Table('price_hits'),
  };
  private closed = false;

  table(name: string): Table {
    if (this.closed) throw new DomainError('closed', 'domain is closed');
    if (name === 'tasks') return this.tables.tasks;
    if (name === 'runs') return this.tables.runs;
    if (name === 'hits') return this.tables.hits;
    if (name === 'alerts') return this.tables.alerts;
    if (name === 'price_hits') return this.tables.price_hits;
    throw new Error(`unknown table ${name}`);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.tables.tasks.close();
    this.tables.runs.close();
    this.tables.hits.close();
    this.tables.alerts.close();
    this.tables.price_hits.close();
  }
}
