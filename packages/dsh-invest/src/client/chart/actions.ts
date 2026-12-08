// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 客户端唯一的动作:`chart.screenshot`。
 *
 * 其余 `chart.*` 动作(读/改文档、跑脚本)都搬到了宿主侧 —— 它们要的东西是
 * 「工作区里的 chart.json + 宿主行情 + 宿主引擎」,页面只是它们的展示面。留在
 * 客户端会让**后台会话**的每一次改图都要求用户把窗口切过来(见
 * `shared/actions.ts` 的 `ActionClass`)。
 *
 * 截图是唯一**结果只存在于渲染里**的动作:画布上那一帧没有别的来源,所以它的
 * `class` 是 `render`,没有本会话的页面时如实回 `client-unavailable`。
 *
 * 失败一律**抛**带 `code` 的错误(壳把它翻译成 `ActionResult`)。用异常而不是返回
 * 联合类型,是因为一条动作里有好几个可能失败的步骤,每个调用点都判一次会漏掉一处 ——
 * 而漏掉的那一处会以一个"成功"的 undefined 回到 agent 手里。
 *
 * @module dsh-invest/client/chart/actions
 */

import {
  codedError,
  type ActionErrorCode,
  type InvestAction,
} from '../../shared/actions.ts';
import type { ActionRegistry } from '../../shared/actions/registry.ts';
import { chartContributionRegistry } from './contributions/registry.ts';
import type { ChartAgentActionContribution } from '../../shared/chart-contributions/types.ts';
import type { ChartController } from './controller.ts';

/** 动作失败时抛出的错误:`code` 来自封闭集合,可选携带撞车时的当前 revision。 */
export type ChartActionError = Error & {
  readonly code: ActionErrorCode;
  readonly revision?: number;
};

/**
 * 造一条带失败码的错误(实体在 `shared/actions`,两半共用)。
 *
 * 保留这个别名是因为 `vela-controller` 与既有用例都按这个名字 import。
 * @param code - 封闭集合里的失败码(壳据此决定是否可重试)。
 * @param message - 给人看的一句话。
 * @param revision - `stale-revision` 时带上撞见的当前 revision。
 * @returns 错误。
 */
export function actionError(
  code: ActionErrorCode,
  message: string,
  revision?: number,
): ChartActionError {
  return codedError(code, message, revision);
}

/** 动作注册所需的依赖。 */
export interface ChartActionDeps {
  readonly actions: ActionRegistry;
  /** 取当前控制器;页面还没挂载时是 undefined。 */
  readonly controller: () => ChartController | undefined;
}

/** 控制器不在 = 页面没挂载;重试有意义,所以不是 client-unavailable。 */
function requireController(deps: ChartActionDeps): ChartController {
  const controller = deps.controller();
  if (controller === undefined) {
    throw actionError('ui-not-ready', '图表页还没挂载控制器(打开 chart 页后重试)。');
  }
  return controller;
}

/**
 * 注册客户端的截图动作。
 *
 * @param deps - 动作注册表与控制器入口。
 * @returns 注销的 disposer。
 */
export function registerChartActions(deps: ChartActionDeps): () => void {
  const actions: InvestAction[] = [
    {
      name: 'chart.screenshot',
      side: 'client',
      class: 'render',
      title: '截取当前图表(PNG,供 agent 查看)',
      args: { type: 'object' },
      autoOpen: 'chart',
      idempotency: 'pure',
      timeoutMs: 20000,
      async run() {
        const dataUrl = requireController(deps).screenshot();
        if (dataUrl === null) {
          throw actionError('ui-not-ready', '当前渲染器不支持截图,或画布还没画完(可重试)。');
        }
        return { dataUrl };
      },
    },
  ];

  for (const contribution of chartContributionRegistry.list('agentAction') as ChartAgentActionContribution[]) {
    actions.push({
      name: contribution.name,
      side: 'client',
      class: contribution.class ?? 'display',
      title: contribution.title,
      args: contribution.args,
      autoOpen: contribution.autoOpen ?? 'chart',
      idempotency: contribution.idempotency ?? 'mutable',
      ...(contribution.timeoutMs === undefined ? {} : { timeoutMs: contribution.timeoutMs }),
      ...(contribution.returns === undefined ? {} : { returns: contribution.returns }),
      ...(contribution.errors === undefined ? {} : { errors: contribution.errors as never }),
      async run(args) {
        const controller = requireController(deps);
        const api = controller.agentApi?.();
        if (api === undefined) throw actionError('ui-not-ready', '图表页还没就绪(打开 chart 页后重试)。');
        return contribution.run(args, api);
      },
    });
  }
  const disposers = actions.map((action) => deps.actions.register(action));
  return () => {
    for (const dispose of disposers) dispose();
  };
}
