// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 核心 `investActions` / `InvestAction` 的结构重述。
 *
 * 包在 host build 里不 value-import 核心；这里只声明动作面真正用到的字段。
 *
 * @module dsh-invest-indicator/host/action-types
 */

/** 动作运行上下文。 */
export interface RunContext {
  readonly cwd?: string;
  readonly sessionId?: string;
  readonly signal?: AbortSignal;
}

/** 一个动作。 */
export interface CandidateAction {
  readonly name: string;
  readonly side: 'host' | 'client';
  readonly class?: 'render' | 'display' | 'headless';
  readonly title: string;
  readonly args: Record<string, unknown>;
  readonly idempotency: 'pure' | 'mutable';
  readonly returns?: Record<string, unknown>;
  readonly errors?: readonly string[];
  run(args: unknown, context?: RunContext): Promise<unknown>;
}

/** 动作注册表的最小面。 */
export interface IndicatorActionRegistry {
  register(action: CandidateAction): () => void;
  get(name: string): CandidateAction | undefined;
}
