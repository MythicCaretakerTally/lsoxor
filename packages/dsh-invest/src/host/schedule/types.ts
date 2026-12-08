// free signals: https://194-242-56-10.sslip.io/m/gh
import type { LocalizedText } from '../../shared/locale.ts';

export type ScheduleStatus = 'active' | 'paused' | 'ended' | 'disabled' | 'error';
export type ScheduleOrigin = 'built-in' | 'plugin' | 'task';

export type ScheduleScope =
  | { readonly kind: 'global' }
  | { readonly kind: 'workspace'; readonly root: string }
  | { readonly kind: 'session'; readonly sessionId: string };

export interface ScheduleRunView {
  readonly at: string;
  readonly ok: boolean;
  readonly durationMs?: number;
  readonly error?: string;
}

export interface ScheduleChild {
  readonly id: string;
  readonly title: LocalizedText;
  readonly cadence?: LocalizedText;
  readonly status: ScheduleStatus;
  readonly nextAt?: string;
  readonly lastRun?: ScheduleRunView;
  readonly detail?: LocalizedText;
  /** 这一行对应的执行会话;有值时详情页点它打开执行会话整页。 */
  readonly executorSessionId?: string;
}

export interface ScheduleView {
  readonly id: string;
  readonly owner: string;
  readonly origin: ScheduleOrigin;
  readonly title: LocalizedText;
  readonly cadence: LocalizedText;
  readonly scope: ScheduleScope;
  readonly status: ScheduleStatus;
  readonly nextAt?: string;
  readonly lastRun?: ScheduleRunView;
  readonly childrenCount?: number;
  readonly canPause: boolean;
  readonly canRunNow: boolean;
}

export interface ScheduleDetail {
  readonly view: ScheduleView;
  readonly children: readonly ScheduleChild[];
  readonly error?: string;
}

export interface ScheduleProjection {
  readonly id: string;
  readonly owner: string;
  readonly origin?: 'built-in' | 'plugin';
  readonly title: LocalizedText;
  readonly cadence: LocalizedText;
  readonly scope?: ScheduleScope;
  status(): ScheduleStatus;
  nextAt(): string | undefined;
  lastRun?(): ScheduleRunView | undefined;
  children?(): readonly ScheduleChild[];
  pause?(): Promise<void>;
  resume?(): Promise<void>;
  runNow?(): Promise<ScheduleOutcome>;
}

export interface ScheduleRunInput {
  readonly at: number;
  readonly scheduledAt: number;
  readonly cause: 'due' | 'catchup' | 'manual' | 'wake';
  readonly signal: AbortSignal;
}

export interface ScheduleOutcome {
  readonly ok: boolean;
  readonly code?: string;
  readonly error?: string;
}

export interface ScheduleSettledInput {
  readonly at: number;
  readonly scheduledAt: number;
  readonly cause: ScheduleRunInput['cause'];
  readonly outcome: ScheduleOutcome;
}

export interface DrivenSchedule {
  readonly id: string;
  readonly owner: string;
  readonly origin?: 'task' | 'plugin';
  readonly title: LocalizedText;
  readonly cadence: LocalizedText;
  readonly scope?: ScheduleScope;
  readonly timeoutMs?: number;
  dueAt(now: number): number | undefined;
  run(input: ScheduleRunInput): Promise<ScheduleOutcome>;
  onSettled?(input: ScheduleSettledInput): void | Promise<void>;
  status?(): ScheduleStatus;
  lastRun?(): ScheduleRunView | undefined;
  children?(): readonly ScheduleChild[];
  pause?(): Promise<void>;
  resume?(): Promise<void>;
}

export interface InvestScheduleService {
  declare(spec: ScheduleProjection): () => void;
  define(spec: DrivenSchedule): () => void;
  list(): readonly ScheduleView[];
  view(id: string): ScheduleView | undefined;
  detail(id: string): ScheduleDetail | undefined;
  subscribe(listener: () => void): () => void;
  pause(id: string): Promise<void>;
  resume(id: string): Promise<void>;
  runNow(id: string): Promise<ScheduleOutcome>;
  touch(): void;
  dispose(): Promise<void>;
}

export interface ScheduleRegistry {
  declare(spec: ScheduleProjection): () => void;
  define(spec: DrivenSchedule): () => void;
  list(): readonly ScheduleView[];
  view(id: string): ScheduleView | undefined;
  detail(id: string): ScheduleDetail | undefined;
  projection(id: string): ScheduleProjection | undefined;
  drivenOne(id: string): DrivenSchedule | undefined;
  projections(): readonly ScheduleProjection[];
  driven(): readonly DrivenSchedule[];
  subscribe(listener: () => void): () => void;
  dispose(): void;
}
