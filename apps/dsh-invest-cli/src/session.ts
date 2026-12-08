// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 会话身份：只从环境变量来。
 *
 * 能被命令行指定就等于能被冒充 —— 拿别人的会话去批单、去接管 Executor Session。所以这里
 * 没有 `--session-id`，`--args` 里的同名键另有检查（见 `main.ts`）。
 *
 * 空串归一成 undefined：宿主用"缺席"表示没有会话线索，空串会变成一个谁也匹配
 * 不上的 id。
 */
export function sessionIdOf(env: NodeJS.ProcessEnv): string | undefined {
  const value = env.DSH_SESSION_ID;
  return value === undefined || value === '' ? undefined : value;
}
