// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 订阅归属的工作区：会话优先，页面自报的工作区兜底。
 *
 * 为什么需要兜底：`hello` 在页面还没拿到会话时就发出去了（侧栏在页面启动后
 * 才渲染），于是整条连接 `sessionId === undefined`。市场订阅靠工作区选代理与
 * 缓存分片，缺了它就会去读全局设置 —— 用户的代理配在工作区、全局是关的，
 * 上游连接于是直连并失败，盘口永远空着，而同页的 HTTP 请求（带 workspace 头）
 * 一切正常。
 *
 * 页面之后的 `page` 帧带着它自己绑定的 workspace，可信度与 HTTP 的
 * `x-dsh-invest-workspace` 相同（同一个浏览器上下文），所以用它兜底不会放宽边界。
 *
 * @module dsh-invest/host/mux/kinds/workspace
 */

/** 解析输入：连接上的会话与页面自报的工作区。 */
export interface WorkspaceHints {
  readonly sessionId?: string;
  readonly workspace?: string;
}

/**
 * 会话 → 工作区；解析不到时用页面自报的工作区。
 *
 * **没有会话时不能问 `workspaceOf`**：宿主的会话解析器在拿不到会话时会回退到
 * 进程 cwd（`createWorkspaceResolver` 的最后一级），那不是页面的工作区。用一个
 * 假的 cwd 去找代理/凭据，表现就是「页面的 HTTP 一切正常，订阅却直连失败」。
 * @param hints - 会话与工作区提示。
 * @param workspaceOf - 宿主按会话解析工作区的端口。
 * @returns 工作区绝对路径；都没有时 undefined。
 */
export async function resolveWorkspace(
  hints: WorkspaceHints,
  workspaceOf?: (sessionId?: string) => Promise<string | undefined> | string | undefined,
): Promise<string | undefined> {
  const sessionId = typeof hints.sessionId === 'string' && hints.sessionId.trim() !== ''
    ? hints.sessionId.trim()
    : undefined;
  if (sessionId !== undefined) {
    try {
      const resolved = await workspaceOf?.(sessionId);
      if (resolved !== undefined && resolved.trim() !== '') return resolved;
    } catch {
      // 会话目录读不到不是订阅失败的理由：页面自报的工作区仍然可用。
    }
  }
  const hint = hints.workspace?.trim();
  return hint === undefined || hint === '' ? undefined : hint;
}
