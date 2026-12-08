/** 受控的 executor session format 错误码。 */
export type SessionFormatErrorCode =
  | 'invalid-header'
  | 'invalid-envelope'
  | 'missing-executors'
  | 'secret-field'
  | 'invalid-event'
  | 'unknown-event'
  | 'sequence';

/** 所有校验失败都落在这个错误类型上；message 以 code 开头。 */
export class SessionFormatError extends Error {
  readonly code: SessionFormatErrorCode;

  constructor(code: SessionFormatErrorCode, detail: string, options?: ErrorOptions) {
    super(`${code}: ${detail}`, options);
    this.name = 'SessionFormatError';
    this.code = code;
  }
}
