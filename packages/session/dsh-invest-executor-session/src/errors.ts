export type SessionLifecycleErrorCode =
  | 'invalid-header'
  | 'not-found'
  | 'sequence'
  | 'foreign-target'
  | 'invalid-target'
  | 'invalid-transition'
  | 'dangling-ref'
  | 'agent-unbound'
  | 'duplicate-action'
  | 'unknown-subscription'
  | 'closed';

export class SessionLifecycleError extends Error {
  readonly code: SessionLifecycleErrorCode;

  constructor(code: SessionLifecycleErrorCode, detail: string, options?: ErrorOptions) {
    super(`${code}: ${detail}`, options);
    this.name = 'SessionLifecycleError';
    this.code = code;
  }
}
