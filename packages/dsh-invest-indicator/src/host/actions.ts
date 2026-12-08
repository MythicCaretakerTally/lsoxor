/**
 * 指标库的宿主 Agent 动作：搜索、读源码、挂到执行会话。
 *
 * 只注册到最后由核心提供的 `investActions` 注册表；没有注册表时整组缺席，
 * 不挡插件启动。执行会话动作复用核心的 `executor.actions` 与 `executor.submit`，
 * 不自己解析执行器内部结构。
 *
 * @module dsh-invest-indicator/host/actions
 */

import type {
  CandidateAction,
  IndicatorActionRegistry,
  RunContext,
} from './action-types.ts';
import type { IndicatorStore, IndicatorSearchQuery } from './store.ts';

/** 动作依赖。 */
export interface IndicatorActionDeps {
  store(workspace?: string): IndicatorStore;
  warn(message: string): void;
  actions?: IndicatorActionRegistry;
}

/** 带失败码的错误。 */
function coded(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

/** 参数对象。 */
function objectOf(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw coded('bad-args', '参数必须是对象');
  return value as Record<string, unknown>;
}

/** 必填字符串。 */
function stringOf(value: unknown, key: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw coded('bad-args', `${key} 必填`);
  return value.trim();
}

/** 一个 query 参数。 */
function searchArgs(args: unknown): IndicatorSearchQuery {
  const value = objectOf(args);
  const categories = Array.isArray(value['categories'])
    ? value['categories'].filter((one): one is string => typeof one === 'string')
    : undefined;
  const source = value['source'];
  return {
    ...(typeof value['q'] === 'string' ? { q: value['q'] } : {}),
    ...(categories === undefined || categories.length === 0 ? {} : { categories }),
    ...(value['scope'] === 'mine' || value['scope'] === 'all' ? { scope: value['scope'] } : {}),
    ...(source === 'official' || source === 'thirdparty' || source === 'user' ? { ownership: source } : {}),
    ...(value['sort'] === 'title' || value['sort'] === 'updated' || value['sort'] === 'relevance'
      ? { sort: value['sort'] } : {}),
    ...(typeof value['offset'] === 'number' ? { offset: value['offset'] } : {}),
    ...(typeof value['limit'] === 'number' ? { limit: value['limit'] } : {}),
    ...(typeof value['favorite'] === 'boolean' ? { favorite: value['favorite'] } : {}),
    ...(Array.isArray(value['ids']) ? { ids: value['ids'].filter((one): one is string => typeof one === 'string') } : {}),
    ...(Array.isArray(value['refs']) ? { refs: value['refs'].filter((one): one is string => typeof one === 'string') } : {}),
  };
}

/** 造指标库动作。 */
export function indicatorActions(deps: IndicatorActionDeps): CandidateAction[] {
  const search: CandidateAction = {
    name: 'indicator.search',
    side: 'host',
    class: 'headless',
    title: '按关键词 / 分类 / 来源 / 收藏搜索指标库（官方、第三方与我的脚本）',
    args: {
      type: 'object',
      properties: {
        q: { type: 'string', description: '标题、中文名、说明、key' },
        categories: { type: 'array', items: { type: 'string', enum: ['trend', 'channel', 'momentum', 'volatility', 'volume', 'statistics', 'cycle', 'other'] } },
        scope: { type: 'string', enum: ['catalog', 'mine', 'all'], description: '缺省 catalog；mine 只读我的；all 含我的' },
        source: { type: 'string', enum: ['official', 'thirdparty', 'user'] },
        sort: { type: 'string', enum: ['relevance', 'title', 'updated'] },
        favorite: { type: 'boolean' },
        offset: { type: 'number' },
        limit: { type: 'number' },
        ids: { type: 'array', items: { type: 'string' } },
        refs: { type: 'array', items: { type: 'string' } },
      },
    },
    idempotency: 'pure',
    returns: { type: 'object' },
    errors: ['bad-args', 'data-unavailable'],
    async run(args, context) {
      const store = deps.store(context?.cwd);
      await store.ensureOfficial();
      return store.search(searchArgs(args));
    },
  };

  const get: CandidateAction = {
    name: 'indicator.get',
    side: 'host',
    class: 'headless',
    title: '读一条指标库条目的 Pine 源码、hash、版本与来源',
    args: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
    idempotency: 'pure',
    returns: { type: 'object' },
    errors: ['bad-args', 'not-found', 'data-unavailable'],
    async run(args, context) {
      const value = objectOf(args);
      const id = stringOf(value['id'], 'id');
      const store = deps.store(context?.cwd);
      await store.ensureOfficial();
      const source = store.readSource(id);
      if (source === undefined) throw coded('not-found', '指标不存在');
      return source;
    },
  };

  const attach: CandidateAction = {
    name: 'executor.indicator_attach',
    side: 'host',
    class: 'display',
    title: '把指标库脚本写进一个执行会话，并返回 script id 与会话',
    args: {
      type: 'object', required: ['executorSessionId', 'indicatorId'],
      properties: {
        executorSessionId: { type: 'string' },
        indicatorId: { type: 'string', description: '指标库 UUID；原生 id 不支持' },
        name: { type: 'string', description: '会话里的脚本名；缺省用指标标题' },
        plot: { type: 'string', description: '输出 plot id；缺省取 plots[0]' },
        timeframe: { type: 'string', description: '默认周期；缺省沿用会话当前周期' },
        timeline: { type: 'string', description: '旧参数名，等价于 timeframe' },
      },
    },
    idempotency: 'mutable',
    returns: { type: 'object' },
    errors: ['bad-args', 'not-found', 'plot-not-found', 'untrusted-source', 'not-implemented', 'blocked-session', 'timeout'],
    async run(args, context) {
      const value = objectOf(args);
      const executorSessionId = stringOf(value['executorSessionId'], 'executorSessionId');
      const indicatorId = stringOf(value['indicatorId'], 'indicatorId');
      if (indicatorId.startsWith('native:')) throw coded('bad-args', '原生指标没有可写回会话的脚本');
      const store = deps.store(context?.cwd);
      for (const key of ['name', 'plot', 'timeframe', 'timeline']) {
        if (value[key] !== undefined && typeof value[key] !== 'string') throw coded('bad-args', `${key} 必须是字符串`);
      }
      const source = store.readSource(indicatorId);
      if (source === undefined) throw coded('not-found', '指标不存在');
      if (!source.trusted) throw coded('untrusted-source', '这个指标来自未信任的来源');
      const plot = typeof value['plot'] === 'string' && value['plot'].trim() !== ''
        ? value['plot'].trim()
        : source.plots[0]?.id;
      if (value['plot'] !== undefined && (plot === undefined || !source.plots.some((one) => one.id === plot))) {
        throw coded('plot-not-found', '指标没有这个 plot');
      }
      const timeframe = typeof value['timeframe'] === 'string' && value['timeframe'].trim() !== ''
        ? value['timeframe'].trim()
        : typeof value['timeline'] === 'string' && value['timeline'].trim() !== ''
          ? value['timeline'].trim()
          : undefined;
      const actions = deps.actions;
      if (actions === undefined) throw coded('not-implemented', '这个部署没有执行会话动作面');
      const list = actions.get('executor.actions');
      const submit = actions.get('executor.submit');
      if (list === undefined || submit === undefined) throw coded('not-implemented', '这个部署没有执行会话动作面');
      const view = await list.run({ executorSessionId, name: 'script.write' }, context) as { target?: unknown };
      if (view?.target === undefined) throw coded('not-implemented', '执行会话没有 script.write 动作');
      const name = typeof value['name'] === 'string' && value['name'].trim() !== '' ? value['name'].trim() : source.nameZh;
      const result = await submit.run({
        executorSessionId,
        name: 'script.write',
        target: view.target,
        args: {
          title: name,
          script: source.source,
          indicatorId,
          ...(plot === undefined ? {} : { plot }),
          ...(timeframe === undefined ? {} : { timeframe }),
        },
      }, context);
      const resultRecord = typeof result === 'object' && result !== null
        ? result as { result?: Record<string, unknown>; data?: Record<string, unknown> }
        : undefined;
      const meta = resultRecord?.result ?? resultRecord?.data ?? {};
      return {
        attached: true,
        executorSessionId,
        indicatorId,
        name,
        ...(plot === undefined ? {} : { plot }),
        ...(timeframe === undefined ? {} : { timeframe }),
        sourceHash: source.sourceHash,
        version: source.version,
        scriptId: meta['scriptId'],
        digest: meta['digest'],
        chars: meta['chars'],
        result,
      };
    },
  };

  const attachStrategy: CandidateAction = {
    name: 'indicator.attach_strategy',
    side: 'host',
    class: 'display',
    title: '把指标库脚本写进策略模板，只影响之后新建的执行会话',
    args: {
      type: 'object', required: ['strategyId', 'indicatorId'],
      properties: {
        strategyId: { type: 'string' },
        indicatorId: { type: 'string', description: '指标库 UUID；原生 id 不支持' },
        plot: { type: 'string', description: '输出 plot id；缺省取 plots[0]' },
        timeframe: { type: 'string', description: '策略信号周期' },
      },
    },
    idempotency: 'mutable',
    returns: { type: 'object' },
    errors: ['bad-args', 'not-found', 'plot-not-found', 'untrusted-source', 'not-implemented', 'data-unavailable'],
    async run(args, context) {
      const value = objectOf(args);
      const strategyId = stringOf(value['strategyId'], 'strategyId');
      const indicatorId = stringOf(value['indicatorId'], 'indicatorId');
      if (indicatorId.startsWith('native:')) throw coded('bad-args', '原生指标没有可写回策略的脚本');
      for (const key of ['plot', 'timeframe']) {
        if (value[key] !== undefined && typeof value[key] !== 'string') throw coded('bad-args', `${key} 必须是字符串`);
      }
      const store = deps.store(context?.cwd);
      const source = store.readSource(indicatorId);
      if (source === undefined) throw coded('not-found', '指标不存在');
      if (!source.trusted) throw coded('untrusted-source', '这个指标来自未信任的来源');
      const plot = typeof value['plot'] === 'string' && value['plot'].trim() !== ''
        ? value['plot'].trim()
        : source.plots[0]?.id;
      if (value['plot'] !== undefined && (plot === undefined || !source.plots.some((one) => one.id === plot))) {
        throw coded('plot-not-found', '指标没有这个 plot');
      }
      const setSignal = deps.actions?.get('strategy.signal.set');
      if (setSignal === undefined) throw coded('not-implemented', '这个部署没有策略模板动作');
      const result = await setSignal.run({
        strategyId,
        script: source.source,
        ...(plot === undefined ? {} : { plot }),
        ...(typeof value['timeframe'] === 'string' && value['timeframe'].trim() !== ''
          ? { timeframe: value['timeframe'].trim() } : {}),
      }, context);
      return {
        attached: true,
        strategyId,
        indicatorId,
        ...(plot === undefined ? {} : { plot }),
        ...(typeof value['timeframe'] === 'string' && value['timeframe'].trim() !== ''
          ? { timeframe: value['timeframe'].trim() } : {}),
        sourceHash: source.sourceHash,
        version: source.version,
        result,
      };
    },
  };

  return [search, get, attach, attachStrategy];
}

/** 把动作注册表挂到 deps 上；已存在时返回 undefined。 */
export function withRegistry(deps: IndicatorActionDeps, registry: IndicatorActionRegistry): IndicatorActionDeps {
  return { ...deps, actions: registry };
}

/** 注册动作；返回 disposer。 */
export function registerIndicatorActions(registry: IndicatorActionRegistry, deps: IndicatorActionDeps): () => void {
  const actions = indicatorActions(withRegistry(deps, registry));
  const offs = actions.map((action) => registry.register(action));
  return () => { for (const off of offs) off(); };
}

/** 运行上下文类型别名，避免动作实现 import 核心内部路径。 */
export type IndicatorRunContext = RunContext;
