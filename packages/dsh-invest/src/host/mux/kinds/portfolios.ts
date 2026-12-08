// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 组合视图 kind：一个工作区的账户/策略切片，宿主侧派生后按变更推送。
 *
 * 身份只含**工作区**：页面 id、订阅 id 都不进身份，两个窗口看同一份组合必须
 * 命中一条上游。组合的结构随成交与账户/策略写入变化；现价由 `quotes` 订阅
 * 单独推送，资产页合并两者——这里没有轮询节奏。
 *
 * @module dsh-invest/host/mux/kinds/portfolios
 */

import type { KindInfo } from '../../../shared/mux/wire.ts';
import type { MuxPlanner } from '../broker.ts';
import type { MuxHandle, MuxSink } from '../server.ts';
import type { PortfolioView } from '../../../shared/trading/portfolio.ts';

/** kind 目录项。 */
export const PORTFOLIOS_KIND_INFO: KindInfo = {
  id: 'portfolios',
  title: { zh: '组合视图', en: 'Portfolios' },
  key: 'structured',
  delivery: 'latest',
  version: 1,
};

/** 归一后的 key。 */
export interface PortfoliosKey {
  /** 页面声明的工作区绝对路径；缺省按会话解析。 */
  readonly workspace?: string;
  /** 只要增量帧；不参与身份。 */
  readonly delta?: true;
}

/** 订阅工厂的入参。 */
export interface PortfoliosSubscriptionInput {
  readonly workspace: string;
  readonly emit: (frame: unknown, meta: { readonly asOf: number }) => void;
  readonly status?: (state: 'live' | 'retrying' | 'down') => void;
  readonly error: (code: string, message: string) => void;
}

/** 订阅工厂的句柄。 */
export interface PortfoliosSubscriptionHandle {
  stop(): void;
  refresh?(): void;
  readonly mode: 'stream';
}

/** 订阅工厂。 */
export type PortfoliosSubscriptionFactory = (
  input: PortfoliosSubscriptionInput,
) => PortfoliosSubscriptionHandle;

/** 构造参数。 */
export interface PortfoliosPlannerOptions {
  /** 按浏览器会话解析工作区；给了显式路径时用它。组合读路径需要它。 */
  readonly workspaceOf?: (sessionId: string | undefined, workspace?: string) => Promise<string | undefined>;
  /** 订阅工厂；生产实现是 `createPortfolioSubscription`。 */
  readonly openSubscription?: PortfoliosSubscriptionFactory;
}

function badArgs(message: string): never {
  throw Object.assign(new Error(message), { code: 'bad-args' });
}

/**
 * 归一 portfolios 的 key。
 * @param raw - 客户端给的原始值。
 * @returns 规整后的 key；非法时抛 `bad-args`。
 */
export function normalizePortfoliosKey(raw: unknown): PortfoliosKey {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) badArgs('key 必须是对象');
  const row = raw as Record<string, unknown>;
  for (const key of Object.keys(row)) {
    if (key !== 'workspace' && key !== 'delta') badArgs(`未知字段 ${key}`);
  }
  const rawWorkspace = row['workspace'];
  if (rawWorkspace !== undefined && (typeof rawWorkspace !== 'string' || rawWorkspace.trim() === '')) {
    badArgs('workspace 必须是非空字符串');
  }
  const delta = row['delta'];
  if (delta !== undefined && delta !== true) badArgs('delta 只能是 true');
  return {
    ...(rawWorkspace === undefined ? {} : { workspace: rawWorkspace.trim() }),
    ...(delta === true ? { delta: true as const } : {}),
  };
}

/**
 * 把完整组合帧投影成增量帧。
 *
 * 组合按 portfolio 切片：切片内任一持仓变就 upsert 整个切片，切片消失走 remove。
 * 每个订阅者一份，`seq/base` 让客户端发现漏帧并重订阅。
 * @returns 投影函数；输入不是组合帧时原样返回。
 */
export function createPortfoliosDeltaProjector(): (payload: unknown) => unknown {
  let last: Map<string, PortfolioView> | undefined;
  let lastFailures: unknown = [];
  let seq = 0;
  return (payload) => {
    if (typeof payload !== 'object' || payload === null) return payload;
    const frame = payload as Record<string, unknown>;
    const portfolios = frame['portfolios'];
    if (!Array.isArray(portfolios)) return payload;
    const list = portfolios as readonly PortfolioView[];
    const failures = Array.isArray(frame['failures']) ? frame['failures'] : [];
    if (last === undefined) {
      last = new Map(list.map((portfolio) => [portfolio.id, portfolio]));
      lastFailures = failures;
      seq = 0;
      return { portfolios: list, failures, seq };
    }
    const upsert = list.filter((portfolio) => {
      const previous = last?.get(portfolio.id);
      return previous === undefined || JSON.stringify(previous) !== JSON.stringify(portfolio);
    });
    const nextIds = new Set(list.map((portfolio) => portfolio.id));
    const remove = [...last.keys()].filter((id) => !nextIds.has(id));
    for (const portfolio of upsert) last.set(portfolio.id, portfolio);
    for (const id of remove) last.delete(id);
    const failuresChanged = JSON.stringify(lastFailures) !== JSON.stringify(failures);
    lastFailures = failures;
    const base = seq;
    seq += 1;
    return {
      delta: { upsert, remove },
      ...(failuresChanged ? { failures } : {}),
      base,
      seq,
    };
  };
}

/**
 * 造 portfolios 规划器。
 * @param options - 工作区解析与订阅工厂。
 * @returns 规划器。
 */
export function createPortfoliosPlanner(options: PortfoliosPlannerOptions): MuxPlanner {
  return async (request) => {
    const key = normalizePortfoliosKey(request.key);
    let workspace: string | undefined;
    try {
      workspace = key.workspace === undefined
        ? await options.workspaceOf?.(request.sessionId)
        : await options.workspaceOf?.(request.sessionId, key.workspace);
    } catch {
      workspace = undefined;
    }
    if (workspace === undefined || workspace.trim() === '') {
      throw Object.assign(new Error('拿不到工作区，组合视图无法订阅'), { code: 'bad-args' });
    }
    const identity = ['portfolios', workspace].join('\u0000');

    return {
      identity,
      ...(key.delta === true ? { project: createPortfoliosDeltaProjector() } : {}),
      open: async (sink: MuxSink): Promise<MuxHandle> => {
        if (options.openSubscription === undefined) {
          throw Object.assign(new Error('组合订阅没有上游'), { code: 'internal' });
        }
        const handle = options.openSubscription({
          workspace,
          emit: (frame, meta) => { sink.push(frame, meta); },
          status: (state) => sink.status(state),
          error: (code, message) => sink.error(code, message),
        });
        return {
          stop: () => handle.stop(),
          ...(handle.refresh === undefined ? {} : { refresh: () => { handle.refresh?.(); } }),
          mode: handle.mode,
        };
      },
    };
  };
}
