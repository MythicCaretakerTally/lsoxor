// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 按 **agent session** 分片的浏览器存储键。
 *
 * 投资 tab 的页面状态（停在哪个一级页面、详情页停在哪一个 tab、图表上那条手动
 * 执行会话）属于**当前这一屏会话**，不属于整个浏览器：宿主切 agent session 时
 * 右侧栏正文常常原地复用，用一份全局键就会把 A 工作区的路径/执行会话 id 带进
 * B 工作区 —— 那边没有 A 的文件，读侧只剩 404。
 *
 * 全局外观偏好（导航顺序与显隐、语言、收藏）**不**走这里，它们本来就该跨会话
 * 一致。判据是「换一个 agent session 后还应不应该保持同一个值」。
 *
 * 没有会话 id 时退回无后缀的旧键：旧宿主、测试与「服务还没到」仍有一份兜底；
 * 有 id 的会话只读自己的分片，所以兜底里那份不会被别的会话继承。
 *
 * @module dsh-invest/client/session-key
 */

/**
 * 给一个存储键加上 agent session 后缀。
 * @param base - 不带会话的键（旧键形状）。
 * @param sessionId - 当前 agent session id；空值表示还不知道。
 * @returns 带会话后缀的键；没有会话时原样返回。
 */
export function sessionScopedKey(base: string, sessionId: string | undefined): string {
  return sessionId === undefined || sessionId.trim() === '' ? base : `${base}:${sessionId}`;
}
