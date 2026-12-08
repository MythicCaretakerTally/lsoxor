// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { ExecutorEvent, ExecutorSessionHeader } from 'dsh-invest-executor-session-format';
import { reduceExecutorSessionState, type ExecutorSessionState } from 'dsh-invest-executor-session';
import { latestTitle } from 'dsh-invest-executor-session-title';
import type { ExecutorSessionStatus } from './view.ts';

export interface ExecutorSessionRecord {
  readonly id: string;
  readonly header: ExecutorSessionHeader;
  events(options?: { fromSeq?: number; toSeq?: number; limit?: number }): AsyncIterable<ExecutorEvent>;
  /** 日志当前末尾 seq；有它才能只读检查点之后的尾部。允许异步读（读侧不打开句柄）。 */
  lastSeq?(): number | Promise<number>;
}

export interface ExecutorSessionSource {
  get(executorSessionId: string): Promise<ExecutorSessionRecord | undefined>;
}

export function foldStatus(events: readonly ExecutorEvent[]): ExecutorSessionStatus {
  const state: ExecutorSessionState = reduceExecutorSessionState(events);
  return state;
}

export function foldTitle(events: readonly ExecutorEvent[]): string {
  return latestTitle(events)?.title ?? '';
}


/** 一条持久化投影检查点；`payload` 是 API 包的 ProjectionCheckpointState。 */
export interface ExecutorProjectionCheckpointRecord {
  readonly asOfSeq: number;
  readonly kind: 'full' | 'anchor';
  readonly stateVersion: number;
  readonly headerDigest: string;
  readonly payload: unknown;
  readonly chatBaseline?: unknown;
}

/** API 读路径对检查点存储的最小依赖。 */
export interface ExecutorProjectionPort {
  read(sessionId: string): Promise<ExecutorProjectionCheckpointRecord | undefined>;
  readAt(sessionId: string, asOfSeq: number): Promise<ExecutorProjectionCheckpointRecord | undefined>;
  write(record: ExecutorProjectionCheckpointRecord & { readonly sessionId: string }): Promise<void>;
}
