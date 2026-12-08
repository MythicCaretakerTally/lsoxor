// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 理杏仁这一面的错误分类。
 *
 * 核心只认识 `rate-limited` / `not-covered` / `upstream-error` 三种可重试语义；
 * `bad-args` 是参数错误，不该被当成上游故障。混成一种的后果是页面每 5s 重试一次
 * 被封的接口。
 *
 * @module dsh-invest-provider-lixinger/host/errors
 */

/** 本包会抛出的失败类别。 */
export type LixingerErrorCode = 'bad-args' | 'rate-limited' | 'not-covered' | 'unconfigured' | 'upstream-error';

/** 带数据面分类的错误。 */
export class LixingerError extends Error {
  readonly code: LixingerErrorCode;

  constructor(code: LixingerErrorCode, message: string) {
    super(message);
    this.name = 'LixingerError';
    this.code = code;
  }
}

/**
 * 把本包的异常折成核心认识的三分类。
 * @param error - 任意异常。
 * @returns 分类；`bad-args` 与非本包异常返回 undefined（交给结构分类）。
 */
export function classifyLixingerError(error: unknown): 'rate-limited' | 'not-covered' | 'unconfigured' | 'upstream-error' | undefined {
  if (!(error instanceof LixingerError)) return undefined;
  return error.code === 'bad-args' ? undefined : error.code;
}

/**
 * 没有配置 Token 时的失败说明。
 *
 * 只提字段**名**，永不回显值；文案要给得出下一步（界面上哪张卡片能填）。
 * @returns 可重试的失败说明。
 */
export function missingTokenError(): LixingerError {
  return new LixingerError(
    'unconfigured',
    '未配置理杏仁 Token：在「投资设置 → 理杏仁」里保存，或设置环境变量 LIXINGER_TOKEN 后重启。',
  );
}
