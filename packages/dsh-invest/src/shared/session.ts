// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 会话标识的 wire 常量(双半共享)。
 *
 * 客户端把「这一页属于哪个会话」放进请求头,Host 据此选中该会话的工作区。
 * **它不是凭据**:只在本机路由上使用,值就是宿主自己的 session id,不携带权限。
 *
 * @module dsh-invest/shared/session
 */

/** 请求头名:页面所属的会话 id。 */
export const SESSION_HEADER = 'x-dsh-invest-session';

/**
 * 请求头名:页面所在工作区的绝对路径。
 *
 * 会话服务偶尔比 apply 晚到/不可用,只有 session id 时 Host 会退回 process.cwd
 * (桌面端是 home,不是当前工作区)。客户端把 `useSession` 拿到的 workspace 直接
 * 带过来,Host 才能在缺会话服务时仍然选中正确目录。
 */
export const WORKSPACE_HEADER = 'x-dsh-invest-workspace';

/**
 * 请求头名:页面当前语言。
 *
 * 宿主的问题/审批面板由 Host 侧发起,那里没有 `ctx.locale`(语言是客户端服务)。
 * 客户端在自己每一次请求上带一次语言,Host 记住最后一次,审批文案就能只出一种
 * 语言,而不是把中英双语塞给用户。
 */
export const LOCALE_HEADER = 'x-dsh-invest-locale';

/**
 * 工作区头的编码前缀。
 *
 * HTTP 头只能是 ISO-8859-1,而工作区路径可以含中文。ASCII 路径原样发(保持旧
 * 宿主可读),非 ASCII 路径加前缀后 percent-encode;宿主按前缀决定要不要解码。
 */
const WORKSPACE_ENCODED_PREFIX = 'enc:';

/**
 * 把工作区路径变成可放进请求头的值。
 * @param workspace - 绝对路径。
 * @returns ASCII 安全的头值。
 */
export function encodeWorkspaceHeader(workspace: string): string {
  return /^[\x20-\x7E]*$/.test(workspace)
    ? workspace
    : `${WORKSPACE_ENCODED_PREFIX}${encodeURIComponent(workspace)}`;
}

/**
 * 从请求头还原工作区路径。
 *
 * 没有前缀的值按旧客户端原样使用;前缀后的 `%` 坏掉时也退回原值,不因为一个
 * 请求头让整条路由 400。
 * @param value - 请求头值。
 * @returns 工作区路径,或 undefined。
 */
export function decodeWorkspaceHeader(value: string | undefined): string | undefined {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '') return undefined;
  if (!text.startsWith(WORKSPACE_ENCODED_PREFIX)) return text;
  try {
    return decodeURIComponent(text.slice(WORKSPACE_ENCODED_PREFIX.length));
  } catch {
    return text;
  }
}

/**
 * 实盘执行会话的固定 id（全机唯一）。
 *
 * 它没有「新建 / 选择 / 停止」这些动作：数据固定在 `~/.dsh/invest/live`，宿主与
 * 页面都按这个常量寻址。
 */
export const LIVE_EXECUTOR_SESSION_ID = 'live';

/** 这个 id 是不是实盘会话。 */
export function isLiveExecutorSession(sessionId: string): boolean {
  return sessionId === LIVE_EXECUTOR_SESSION_ID;
}
