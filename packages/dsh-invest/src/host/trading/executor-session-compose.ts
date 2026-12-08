// free signals: https://194-242-56-10.sslip.io/m/gh
import {
  createComposeExecutor, createScriptActions, createSubscriptionActions,
  type ComposeExecutor, type Executor, type OwnAction, type PendingExecutorEvent,
  type ScriptPort, type SubscriptionPort,
} from 'dsh-invest-executor';
import { subscriptionKeyDocs } from '../mux/kinds/key-docs.ts';
import { isKindId } from '../../shared/mux/wire.ts';
import { agentKindAllowed } from './wake-policy.ts';
import { createTriggerActions, type TriggerPort } from './executor-session-triggers.ts';
import type { RestoredInboxItem } from 'dsh-invest-executor';

/**
 * host 侧的 组合根。这一层只做三件事：把订阅动作装成 compose 自有动作、把事件写入口
 * 钉在 service 上、保持同一份 `ComposeExecutor` 语义。
 *
 * `append` 收的是函数而不是 `(service, handle)`：seq/at 的盖章只属于
 * `ExecutorSessionService.append`，宿主已经持有 handle，组合根不该再碰句柄与锁。
 */
export interface SessionComposeOptions {
  readonly executors: readonly Executor[];
  /** 缺席 = 没有订阅能力（fail closed），不是「用默认端口」。 */
  readonly subscriptions?: SubscriptionPort;
  /** 缺席 = 没有触发器动作（只读回放/测试）。 */
  readonly triggers?: TriggerPort;
  /** 缺席 = 没有会话脚本动作（只读回放/测试）。 */
  readonly scripts?: ScriptPort;
  /** 通常写成 `(event) => service.append(handle, event)`。 */
  readonly append: (event: PendingExecutorEvent) => Promise<void>;
  readonly restore?: readonly RestoredInboxItem[];
}

export function createSessionCompose(options: SessionComposeOptions): ComposeExecutor {
  // 动作面只列 agent 真能订的通道：被准入拒掉的 kind 不该出现在 subscribe 的参数说明里。
  const keyDocs = subscriptionKeyDocs().filter((doc) => !isKindId(doc.kind) || agentKindAllowed(doc.kind));
  const ownActions: readonly OwnAction[] = [
    ...(options.subscriptions === undefined ? [] : createSubscriptionActions(options.subscriptions, keyDocs)),
    ...(options.triggers === undefined ? [] : createTriggerActions(options.triggers)),
    ...(options.scripts === undefined ? [] : createScriptActions(options.scripts)),
  ];
  return createComposeExecutor({
    ownActions,
    executors: options.executors,
    append: options.append,
    ...(options.restore === undefined ? {} : { restore: options.restore }),
  });
}
