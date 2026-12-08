// free signals: https://194-242-56-10.sslip.io/m/gh
import type {
  Executor,
  ExecutorAccount,
  ExecutorFactory,
  ExecutorMode,
  RestoredInboxItem,
} from './contract.ts';

export interface ExecutorProviderRegistration {
  readonly pluginId: string;
  readonly kind: string;
  readonly factory: ExecutorFactory;
}

export class ExecutorRegistryError extends Error {
  readonly code: 'duplicate' | 'unknown-provider' | 'bad-factory' | 'closed';

  constructor(code: 'duplicate' | 'unknown-provider' | 'bad-factory' | 'closed', detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'ExecutorRegistryError';
    this.code = code;
  }
}

/** provider 注册表；构造 executor 时不 import 任何 provider。 */
export class ExecutorRegistry {
  private readonly registrations = new Map<string, ExecutorProviderRegistration>();
  private readonly instances = new Map<string, Executor>();
  private closed = false;
  private closePromise: Promise<void> | undefined;

  register(registration: ExecutorProviderRegistration): () => void {
    const key = `${registration.pluginId}/${registration.kind}`;
    if (this.registrations.has(key)) throw new ExecutorRegistryError('duplicate', key);
    this.registrations.set(key, registration);
    let disposed = false;
    return () => {
      if (disposed) return;
      disposed = true;
      if (this.registrations.get(key) === registration) this.registrations.delete(key);
    };
  }

  create(
    executorId: string,
    pluginId: string,
    kind: string,
    mode: ExecutorMode,
    account: ExecutorAccount,
    restore?: readonly RestoredInboxItem[],
  ): Executor {
    if (this.closed) throw new ExecutorRegistryError('closed', executorId);
    const registration = this.registrations.get(`${pluginId}/${kind}`);
    if (registration === undefined) throw new ExecutorRegistryError('unknown-provider', `${pluginId}/${kind}`);
    if (this.instances.has(executorId)) throw new ExecutorRegistryError('duplicate', executorId);
    const executor = registration.factory.create({
      executorId,
      mode,
      account,
      ...(restore === undefined ? {} : { restore }),
    });
    if (executor.executorId !== executorId || executor.account.accountId !== account.accountId) {
      throw new ExecutorRegistryError('bad-factory', executorId);
    }
    this.instances.set(executorId, executor);
    return executor;
  }

  list(): readonly string[] {
    return [...this.registrations.keys()];
  }

  /** 会话关闭后释放 executorId，允许同一个 registry 重新打开持久化会话。 */
  release(executorId: string): void {
    this.instances.delete(executorId);
  }

  /** 每个执行会话一份实例表，避免两个会话共用 paper:binance:spot 时互相 duplicate。 */
  fork(): ExecutorRegistry {
    const next = new ExecutorRegistry();
    for (const [key, registration] of this.registrations) next.registrations.set(key, registration);
    return next;
  }

  async close(): Promise<void> {
    if (this.closePromise !== undefined) return this.closePromise;
    this.closed = true;
    this.closePromise = Promise.all([...this.instances.values()].map((executor) => executor.close())).then(() => undefined);
    return this.closePromise;
  }
}
