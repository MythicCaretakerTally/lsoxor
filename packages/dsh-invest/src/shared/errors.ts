// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 把任意抛出的东西折成一句能读的话。
 *
 * 单独成一个模块只为一件事:**它被复制过四次**(存储校验、注册表、文件源、存储门面),
 * 而"四份各自维护的 `instanceof Error` 判断"迟早会有一份忘了处理非 `Error` 抛出 ——
 * 表现是日志里出现一串 `undefined`,而那时正是最需要看清原因的时刻。
 *
 * `unknown` 而不是 `Error`:JS 允许抛出任何东西,而把签名写成 `Error` 会让调用点
 * 顺手做一次不安全的断言,于是那个断言在真的抛出字符串时变成第二个 bug。
 * @module dsh-invest/shared/errors
 */

/**
 * 把任意值折成一句话。
 * @param error - 被抛出的东西。
 * @returns `Error` 用它的 `message`,否则用字符串化结果。
 */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
