// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 失败分类:Infoway 与核心之间的唯一翻译层。
 *
 * 数据面有两套失败码,它们叠在一起:
 *
 *  - **传输层**:HTTP 4xx/5xx。`429` 是限速,`401` 是 Key 无效。
 *  - **业务层**:HTTP 200 + `{ ret: 5xx, msg }`。`508` 标的不存在、`513` 超出
 *    套餐历史范围、`514` 套餐无权限、`503` K 线条数超限。只看 HTTP 状态码会把
 *    「套餐没权限」当成成功并解析出空数组 —— 图上就是一张空白。
 *
 * 所以两套都要看,并且**把上游的 `msg` 带进报错**(它写得很具体,例如
 * `No permission: INFY.IN`),但绝不回显 API Key。
 *
 * @module dsh-invest-provider-infoway/host/errors
 */

/** 本包的失败码(比核心的闭集多一个 `bad-args`,分类时折成 `not-covered`)。 */
export type InfowayErrorCode = 'rate-limited' | 'not-covered' | 'upstream-error' | 'bad-args';

/** 带封闭错误码的 provider 异常。 */
export class InfowayError extends Error {
  /** 核心据此决定路由状态码与重试语义。 */
  readonly code: InfowayErrorCode;

  /** 上游的业务码(`ret`)或 HTTP 状态码;诊断用,不含秘密。 */
  readonly status?: number;

  constructor(code: InfowayErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'InfowayError';
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

/** 造一个分类错误。 */
export function infowayError(code: InfowayErrorCode, message: string, status?: number): InfowayError {
  return new InfowayError(code, message, status);
}

/**
 * 把任意异常折成核心的数据面错误码。
 * @param error - provider 抛出的东西。
 * @returns 三档之一;不认识时 undefined(核心按 `upstream-error`)。
 */
export function classifyInfowayError(
  error: unknown,
): 'rate-limited' | 'not-covered' | 'upstream-error' | undefined {
  if (!(error instanceof InfowayError)) return undefined;
  // `bad-args` 不是核心认识的码:参数问题在数据面上最接近「这个标的/周期给不了」。
  if (error.code === 'bad-args') return 'not-covered';
  return error.code;
}

/**
 * 缺 API Key。
 *
 * 这是一条**可操作**的说明,不是崩溃:去设置里填,或把 `INFOWAY_API_KEY` 写进
 * `.env`/启动环境之后,下一次请求就会成功。
 */
export function missingKeyError(): InfowayError {
  return new InfowayError(
    'upstream-error',
    'Infoway 缺少 API Key:在「投资设置 → 数据源 → Infoway」里填写，' +
    '或写进 .env（INFOWAY_API_KEY=…），或导出同名环境变量。',
  );
}

/** 上游的 `msg` 里出现这些词时,把 5xx 业务码读成「没有这个标的」。 */
const NOT_FOUND_HINTS = ['not exist', 'not found', 'no product'] as const;

/**
 * HTTP 状态 → 异常。
 * @param status - 上游状态码。
 * @param what - 一句人话,例如 `Infoway K 线`。
 * @returns 一个待抛的异常。
 */
export function errorOfStatus(status: number, what: string): InfowayError {
  if (status === 401 || status === 403) {
    return infowayError('upstream-error', `${what}:Infoway 认证失败(HTTP ${status}):API Key 无效或没有权限。`, status);
  }
  if (status === 429) {
    return infowayError('rate-limited', `${what}:Infoway 限速(HTTP 429),请稍后再试。`, status);
  }
  if (status === 404) {
    return infowayError('not-covered', `${what}:Infoway 没有这个标的(HTTP 404)。`, status);
  }
  return infowayError('upstream-error', `${what}:Infoway 返回 HTTP ${status}。`, status);
}

/**
 * 业务码(`ret`)→ 异常。
 *
 * @param ret - 上游的 `ret`(也可能来自 `{code}` 形状)。
 * @param message - 上游的 `msg` / `message`(原样带进报错)。
 * @param what - 这次调用在做什么(`K 线` / `目录` / `盘口`),便于分诊。
 * @returns 一个待抛的异常。
 */
export function errorOfRet(ret: number, message: string, what: string): InfowayError {
  const text = message.trim() === '' ? `ret ${String(ret)}` : message.trim();
  const where = `Infoway ${what}`;

  if (ret === 429) return infowayError('rate-limited', `${where} 触发限流:${text}`, ret);
  if (ret === 401 || ret === 403) {
    return infowayError('upstream-error', `${where} 认证失败:${text}(检查 INFOWAY_API_KEY)`, ret);
  }
  if (ret === 506 || ret === 508) {
    return infowayError('not-covered', `${where}:${text}`, ret);
  }
  if (ret === 513) {
    return infowayError(
      'not-covered',
      `${where} 超出套餐的历史范围:${text}。免费档只覆盖约半年的分钟/小时历史,日线及以上不受此限。`,
      ret,
    );
  }
  if (ret === 514) {
    return infowayError(
      'not-covered',
      `${where}:这个标的/市场不在当前套餐的权限里(${text})。免费档只开放部分标的,升级套餐或换一个标的。`,
      ret,
    );
  }
  if (NOT_FOUND_HINTS.some((hint) => text.toLowerCase().includes(hint))) {
    return infowayError('not-covered', `${where}:${text}`, ret);
  }
  return infowayError('upstream-error', `${where} 返回 ret ${String(ret)}:${text}`, ret);
}
