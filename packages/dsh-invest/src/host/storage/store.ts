// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 核心的存储门面:打开、读写、状态。
 *
 * ## 三条来自既有实现的纪律,都在这个文件里
 *
 * 1. **打开失败不抛,降级为内存态**(dsh-git 的 `RepoRegistry`)。
 *    domain 打不开时数据仍然可读可写,只是"重启后会丢"—— 而这句必须**说得出来**,
 *    否则用户看到的是"改完过一会儿又变回去了"。
 * 2. **状态有三个字段,不是一个是非**(dsh-git 的悔过注释):`storageError` 是
 *    **打开/读**失败的原因,`lastWriteError` 是**打开成功但写不进去**的原因,
 *    `persistent` 把两个失败面合一。合并成一个 `error` 的后果是 health 撒谎 ——
 *    "打得开"被当成"存得住"。
 * 3. **写要能核对真的落盘了**(dsh-git 的 `assertPersisted`)。所以每个写方法返回
 *    {@link PersistOutcome} 而不是 `void`:`persist()` 故意不抛错,于是"写成功了"
 *    与"写失败了"在调用点无法区分,而路由层正需要区分(磁盘满时不能回 `ok:true`)。
 *
 * ## 内存镜像是读模型
 *
 * 读走内存(同步、可被界面直接消费),写先改内存再落介质。写失败**不回滚内存**:
 * 这一次运行里用户的数据仍然在,下一次写会自然重试 —— 与 dsh-git 相同的取舍。
 * 代价是"界面显示已保存、其实没落盘",这正是 {@link PersistOutcome} 要暴露的东西。
 *
 * @module dsh-invest/host/storage/store
 */

import { describeError } from '../../shared/errors.ts';
import { createLogger } from '../../shared/log.ts';

/** 没有注入诊断出口时的后备(console)。 */
const fallbackLog = createLogger(undefined, 'dsh-invest/storage');
import { INVEST_DOMAIN, tableSpecOf, type TableName, type TableRecords } from './domains.ts';
import { domainLikeOf, type DomainLike, type StorageDomainFace } from './face.ts';

/** 存储的状态。三态与宿主 `configForms` 快照同形,于是界面可以复用同一套文案。 */
export type StorageState = 'uninitialized' | 'ready' | 'unavailable';

/** 存储状态快照。 */
export interface StorageStatus {
  /** 是否已经尝试过打开。 */
  readonly state: StorageState;
  /** 内存与介质是否一致。**两个失败面合一**。 */
  readonly persistent: boolean;
  /** 打开/读失败的原因;没有就是 `null`。 */
  readonly storageError: string | null;
  /** 最近一次写失败的原因;没有就是 `null`。 */
  readonly lastWriteError: string | null;
}

/**
 * 一次写的结果。
 *
 * `changed` 与 `persisted` 是两件事:删除一个不存在的键时 `changed = false` 而
 * `persisted = true`(内存与介质一致,没什么要写的)。
 */
export interface PersistOutcome {
  /** 内存里的值有没有变。 */
  readonly changed: boolean;
  /** 内存与介质是否一致。 */
  readonly persisted: boolean;
  /** 没落盘时的原因。 */
  readonly error: string | null;
}

/** 一张表的读写面。 */
export interface TableHandle<T> {
  /** 全部记录(校验过)。 */
  list(): readonly T[];
  /** 读一条。 */
  get(key: string): T | undefined;
  /** 写一条(整条替换)。 */
  put(key: string, value: T): Promise<PersistOutcome>;
  /** 删一条。 */
  remove(key: string): Promise<PersistOutcome>;
}

/** 构造参数。 */
export interface InvestStoreOptions {
  /** 诊断出口。默认走 console 后备 logger;测试里换成数组收集。 */
  readonly warn?: (message: string) => void;
}

/**
 * 核心的存储门面。
 *
 * 生命周期:创建 → {@link open}(可被 `ctx.inject` 的回调**重放**)→ 读写 →
 * {@link close}(由 `ctx.effect` 的 disposer 调用)。
 */
export class InvestStore {
  private domain: DomainLike | undefined;
  private state: StorageState = 'uninitialized';
  private storageError: string | null = null;
  private lastWriteError: string | null = null;
  private readonly warn: (message: string) => void;
  /** 表名 → 键 → 记录。读模型。 */
  private readonly memory = new Map<string, Map<string, unknown>>();

  constructor(options: InvestStoreOptions = {}) {
    this.warn = options.warn ?? ((message) => { fallbackLog.warn(message); });
  }

  /**
   * 打开 domain 并把已有记录读进内存镜像。
   *
   * **幂等**:已经打开过就直接返回 —— `ctx.inject` 的回调会在服务重新出现时被重放,
   * 而重放时再打开一次会让第二个 domain 实例与内存镜像脱节(dsh-git 踩过同形的坑:
   * 搬了 state 却漏了 domain,于是 `persist()` 永远空转、清单重启即丢)。
   * @param face - `storageDomain` 服务面;缺席时降级。
   * @returns 是否拿到了可持久化的 domain。
   */
  async open(face: StorageDomainFace | undefined): Promise<boolean> {
    if (this.domain !== undefined) return true;
    if (face === undefined) return this.degrade('storageDomain 服务缺席');
    try {
      const opened = domainLikeOf(await face.open(INVEST_DOMAIN));
      if (opened === undefined) return this.degrade('storageDomain.open 返回的形状不符');
      this.hydrate(opened);
      this.domain = opened;
      this.state = 'ready';
      this.storageError = null;
      return true;
    } catch (error) {
      return this.degrade(`打开 storage domain 失败: ${describeError(error)}`);
    }
  }

  /**
   * 关闭。由 `ctx.effect` 的 disposer 调用,所以它**不抛** —— disposer 里抛出的
   * promise 会变成 unhandled rejection,而它的原因会淹没在启动日志里。
   *
   * 先清掉 `domain`(**并且把状态改回 `unavailable` 且记下原因**)再 `close()`:
   * 关掉之后写就不该再承诺持久化,而"为什么不持久化"必须仍然说得出来 ——
   * 否则调用点会拿到 `persisted: false, error: null` 这种无法排查的组合。
   * @returns `close()` 的完成。
   */
  async close(): Promise<void> {
    const domain = this.domain;
    if (domain === undefined) return;
    this.domain = undefined;
    this.state = 'unavailable';
    this.storageError = 'storage domain 已关闭';
    try {
      await domain.close();
    } catch (error) {
      this.warn(`[dsh-invest] 关闭 storage domain 失败: ${describeError(error)}`);
    }
  }

  /** 当前状态。 */
  get status(): StorageStatus {
    return {
      state: this.state,
      persistent: this.state === 'ready' && this.lastWriteError === null,
      storageError: this.storageError,
      lastWriteError: this.lastWriteError,
    };
  }

  /**
   * 取一张表的读写面。
   * @param name - 表名。
   * @returns 该表的句柄;值类型由 {@link TableRecords} 精确给出。
   */
  table<N extends TableName>(name: N): TableHandle<TableRecords[N]> {
    const check = tableSpecOf(name).valueSchema;
    const memory = this.memoryOf(name);
    return {
      // 读走内存,但**仍然过一遍校验器**:镜像里的东西可能来自另一个版本的声明
      // (例如 domain 里存着旧构建写的记录)。校验失败就是失败,不静默放过。
      list: () => [...memory.values()].map((raw) => check(raw)),
      get: (key) => {
        const raw = memory.get(key);
        return raw === undefined ? undefined : check(raw);
      },
      put: async (key, value) => {
        memory.set(key, value);
        return this.persist(name, key, value);
      },
      remove: async (key) => {
        const existed = memory.delete(key);
        return existed
          ? this.forget(name, key)
          : { changed: false, persisted: true, error: null };
      },
    };
  }

  /** 降级:记下原因、说一次、返回 false。**不抛**。 */
  private degrade(reason: string): false {
    this.state = 'unavailable';
    this.storageError = reason;
    this.warn(`[dsh-invest] ${reason};本次运行的数据只存在内存里,重启后会丢失。`);
    return false;
  }

  /** 把已有的记录读进内存镜像。形状不对就让它抛 —— 调用方会折成一次降级。 */
  private hydrate(domain: DomainLike): void {
    for (const name of Object.keys(INVEST_DOMAIN.tables)) {
      const table = domain.table(name);
      for (const [key, value] of table.entries()) {
        this.memoryOf(name).set(key, value);
      }
    }
  }

  /** 取(必要时建立)一张表的内存镜像。 */
  private memoryOf(name: string): Map<string, unknown> {
    const existing = this.memory.get(name);
    if (existing !== undefined) return existing;
    const created = new Map<string, unknown>();
    this.memory.set(name, created);
    return created;
  }

  /** 落一次写。没有 domain 或写失败都折成 `persisted: false` + 原因。 */
  private async persist(table: string, key: string, value: unknown): Promise<PersistOutcome> {
    const domain = this.domain;
    if (domain === undefined) {
      return { changed: true, persisted: false, error: this.storageError };
    }
    try {
      await domain.table(table).put(key, value);
      this.lastWriteError = null;
      return { changed: true, persisted: true, error: null };
    } catch (error) {
      return { changed: true, persisted: false, error: this.noteWriteError(table, error) };
    }
  }

  /** 落一次删。 */
  private async forget(table: string, key: string): Promise<PersistOutcome> {
    const domain = this.domain;
    if (domain === undefined) {
      return { changed: true, persisted: false, error: this.storageError };
    }
    try {
      await domain.table(table).delete(key);
      this.lastWriteError = null;
      return { changed: true, persisted: true, error: null };
    } catch (error) {
      return { changed: true, persisted: false, error: this.noteWriteError(table, error) };
    }
  }

  /** 记下写失败并说一次。**不回滚内存** —— 见文件头。 */
  private noteWriteError(table: string, error: unknown): string {
    const message = `${table}: ${describeError(error)}`;
    this.lastWriteError = message;
    this.warn(`[dsh-invest] 写入失败(${message});内存里的值仍然有效,重启后会丢失。`);
    return message;
  }
}
