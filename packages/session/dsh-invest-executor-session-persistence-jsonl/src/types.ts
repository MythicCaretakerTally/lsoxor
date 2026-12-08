// free signals: https://194-242-56-10.sslip.io/m/gh
/** JSONL reader/backend 的非致命诊断。 */
export interface ExecutorSessionWarning {
  readonly code: 'torn-tail' | 'unreadable-session';
  readonly file: string;
  readonly detail?: string;
}

export type WarningSink = (warning: ExecutorSessionWarning) => void;
