// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 站点开启 `password_login_encryption_enabled` 时的密码封装。
 *
 * new-api 的 v2 信封把 AES key 用 **带 OAEP label `password-v2`** 的 RSA 包起来,
 * 而 Node 的 `publicEncrypt` 只能选 OAEP 哈希、不能设 label。本包不引入第三方
 * RSA 实现,所以遇到这个开关时明确报错,让用户去网页完成登录,而不是发出一个
 * 注定被站点拒绝的信封。
 *
 * 当前部署(`ai.dsh-invest.com`)的 `/api/status` 里该开关为 false。
 *
 * @module dsh-invest-ai/host/password
 */

/** 站点启用了本包无法生成的登录加密信封。 */
export class PasswordEncryptionUnsupported extends Error {
  constructor() {
    super('this deployment encrypts login passwords with an OAEP label Node cannot produce');
    this.name = 'PasswordEncryptionUnsupported';
  }
}

/** 加密所需的站点公钥。 */
export interface PasswordKey {
  readonly keyId: string;
  /** SPKI PEM。 */
  readonly publicKey: string;
}

/**
 * 把密码封成 v2 信封。
 * @param _password - 明文密码。
 * @param _key - 站点公钥与 kid。
 * @returns 不会返回。
 */
export function encryptPassword(_password: string, _key: PasswordKey): string {
  throw new PasswordEncryptionUnsupported();
}
