/**
 * 可绑定 agent 会话的只读投影（host 计算，client 展示）。
 *
 * `live` 只表示此刻有活 agent；`archived` 来自工作区注册表。两者都不触发激活。
 *
 * @module dsh-invest-schedule/shared/session-targets
 */

/** 一个可绑定的 agent 会话。 */
export interface AgentSessionInfo {
  readonly id: string;
  /** 此刻有活 agent；离线会话不会被投递，也不会被唤醒。 */
  readonly live: boolean;
  /** 活 agent 的运行状态；离线时缺席。 */
  readonly status?: 'idle' | 'running';
  /** 已被归档；投递直接跳过。 */
  readonly archived: boolean;
  /** 子 agent 会话；允许绑定，但只在它活着时投递。 */
  readonly subagent: boolean;
}

/** `GET /agent-sessions` 的载荷。 */
export interface AgentSessionRoster {
  readonly sessions: readonly AgentSessionInfo[];
}
