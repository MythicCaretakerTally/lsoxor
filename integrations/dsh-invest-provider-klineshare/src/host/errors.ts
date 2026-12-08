// free signals: https://194-242-56-10.sslip.io/m/gh
/** 上游错误码；`unconfigured` 只给目录用，行/图表仍按可重试处理。 */
export type ProviderErrorCode = 'unconfigured' | 'unauthorized' | 'forbidden' | 'rate-limited' | 'not-covered' | 'bad-args' | 'upstream-error';

export interface ProviderError extends Error {
  readonly code: ProviderErrorCode;
}

export function providerError(code: ProviderErrorCode, message: string): ProviderError {
  return Object.assign(new Error(message), { code });
}

export function credentialMissingError(ref: string): ProviderError {
  return providerError('unconfigured', `KlineShare API Key 未配置（引用名 ${ref}）`);
}
