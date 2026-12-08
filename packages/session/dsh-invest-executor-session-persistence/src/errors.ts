// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/** 持久化层的封闭错误码。 */
export type PersistenceErrorCode = 'not-found' | 'closed' | 'duplicate' | 'io';

/** 所有 store/writer 失败都落在这个类型上。 */
export class PersistenceError extends Error {
  readonly code: PersistenceErrorCode;

  constructor(code: PersistenceErrorCode, detail?: string, options?: ErrorOptions) {
    super(detail === undefined || detail === '' ? code : `${code}: ${detail}`, options);
    this.name = 'PersistenceError';
    this.code = code;
  }
}
