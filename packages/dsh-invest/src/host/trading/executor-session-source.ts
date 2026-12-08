// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行会话的只读来源：页面/快照/历史读日志，不负责把 running 的会话接上。
 *
 * `host.open` 会顺带 attach，而 attach 要连交易所、跑恢复前对账；把它塞进 GET 会让
 * 首屏停在骨架上几十秒。所以读侧只 `inspect` + 读 persistence，恢复走后台
 * `host.resume`。`lastSeq` 现读 `stat`，后台写入的事件仍能让 live 流增量重放。
 *
 * @module dsh-invest/host/trading/executor-session-source
 */

import type { ExecutorSessionRecord, ExecutorSessionSource } from 'dsh-invest-executor-api';
import type { ExecutorSessionPersistence } from 'dsh-invest-executor-session-persistence';
import type { ExecutorSessionHost } from './executor-session-host.ts';

/** 造读取面所需的两个端口；测试可以只给替身。 */
export interface ReadOnlySessionSourceOptions {
  readonly persistence: Pick<ExecutorSessionPersistence, 'read' | 'stat'>;
  readonly host: Pick<ExecutorSessionHost, 'inspect' | 'resume'>;
}

/**
 * 造一条会话的只读来源。
 * @param options - persistence 读端口与 host 的 inspect/resume。
 * @returns `ExecutorSessionSource`；会话不存在时 `get` 返回 undefined。
 */
export function createReadOnlySessionSource(options: ReadOnlySessionSourceOptions): ExecutorSessionSource {
  return {
    async get(executorSessionId): Promise<ExecutorSessionRecord | undefined> {
      const inspection = await options.host.inspect(executorSessionId).catch(() => undefined);
      if (inspection === undefined) return undefined;
      // 「打开页面即恢复」仍成立，但恢复不能挡住这次读。
      if (inspection.state === 'running') options.host.resume(executorSessionId);
      return {
        id: executorSessionId,
        header: inspection.header,
        events: async function* (readOptions) {
          yield* await options.persistence.read(executorSessionId, readOptions);
        },
        lastSeq: async () => (await options.persistence.stat(executorSessionId)).lastSeq,
      };
    },
  };
}
