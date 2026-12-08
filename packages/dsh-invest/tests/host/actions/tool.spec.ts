// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 合并清单与 `invest_action` 工具。
 *
 * 钉的是**面向 agent 的那一个接口**:参数怎么解释、未知动作怎么回、参数预校验
 * 有没有在派发前发生、没有客户端时清单怎么如实说,以及 `render` 能不能把每个
 * 失败码讲成一句人话。这些错了,agent 只会看到「调了什么都没反应」。
 * @module tests/host/actions/tool
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { validateArgs } from '../../../src/host/actions/args.ts';
import { createBroker, type ClientFace } from '../../../src/host/actions/broker.ts';
import { createActionRegistry } from '../../../src/host/actions/registry.ts';
import {
  TOOL_DESCRIPTION,
  toolDescriptionWithHints,
  TOOL_NAME,
  actionContextOf,
  actionDetailOf,
  invoke,
  registerInvestActionTool,
  renderResult,
  type InvestActionToolDefinition,
  type ToolsLike,
} from '../../../src/host/actions/tool.ts';
import { apply } from '../../../src/index.ts';
import {
  failure,
  isRetryable,
  type ActionErrorCode,
  type ActionResult,
  type InvestAction,
  type InvestActionInfo,
} from '../../../src/shared/actions.ts';
import type { IndicatorEngineInfo } from '../../../src/shared/indicator/engine.ts';

/** `list_actions` 带 query 时返回的清单形状。 */
interface Manifest {
  readonly actions: readonly InvestActionInfo[];
  readonly client: { readonly connected: boolean; readonly paths: readonly string[]; readonly path?: string };
  readonly indicatorEngines: readonly IndicatorEngineInfo[];
  readonly hint?: string;
}

/** 裸 `list_actions` 返回的索引形状。 */
interface IndexManifest {
  readonly actionCount: number;
  readonly groups: readonly {
    readonly prefix: string;
    readonly count: number;
    readonly actions: readonly string[];
  }[];
  readonly hint?: string;
  readonly client: { readonly connected: boolean; readonly paths: readonly string[]; readonly path?: string };
  readonly indicatorEngines: readonly IndicatorEngineInfo[];
}

/** 一个宿主动作;默认把收到的参数原样回显。 */
function hostAction(name: string, overrides: Partial<InvestAction> = {}): InvestAction {
  return {
    name,
    side: 'host',
    title: name,
    args: { type: 'object' },
    idempotency: 'pure',
    run: async (args) => ({ echo: args }),
    ...overrides,
  };
}

/** 一个客户端动作的元数据(执行体在浏览器,这里只有清单)。 */
function clientAction(name: string, args: Record<string, unknown> = { type: 'object' }): InvestActionInfo {
  return {
    name,
    side: 'client',
    title: name,
    args,
    autoOpen: 'chart',
    idempotency: 'pure',
  };
}

/** 造一个只装了给定动作的代理。 */
function makeBroker(options: {
  host?: readonly InvestAction[];
  client?: readonly InvestActionInfo[];
  face?: ClientFace;
  indicatorEngines?: () => readonly IndicatorEngineInfo[];
} = {}): ReturnType<typeof createBroker> {
  const registry = createActionRegistry();
  for (const action of options.host ?? []) registry.register(action);
  return createBroker({
    hostActions: registry,
    clientActions: () => options.client ?? [],
    ...(options.face === undefined ? {} : { client: options.face }),
    ...(options.indicatorEngines === undefined ? {} : { indicatorEngines: options.indicatorEngines }),
  });
}

/** 取成功结果的 `result`;失败时让用例带着码失败。 */
function resultOf(result: ActionResult): Record<string, unknown> {
  if (!result.ok) throw new Error(`预期成功,实际是 ${result.code}: ${result.message}`);
  return result.result as Record<string, unknown>;
}

/** 取成功结果并断言是 query 清单。 */
function manifestOf(result: ActionResult): Manifest {
  return resultOf(result) as unknown as Manifest;
}

/** 取成功结果并断言是裸索引。 */
function indexOf(result: ActionResult): IndexManifest {
  return resultOf(result) as unknown as IndexManifest;
}

/** 索引里全部动作名(按分组顺序摊平)。 */
function indexedNames(index: IndexManifest): string[] {
  return index.groups.flatMap((group) => [...group.actions]);
}

/** 断言失败码,并把失败结果返回给后续断言。 */
function expectCode(result: ActionResult, code: ActionErrorCode): Extract<ActionResult, { ok: false }> {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error(`预期失败码 ${code},实际成功`);
  expect(result.code).toBe(code);
  return result;
}

describe('list_actions 与合并清单', () => {
  test('裸调用只回索引:按前缀分组动作名,不带参数 schema', async () => {
    const broker = makeBroker({
      host: [hostAction('backtest.run')],
      client: [clientAction('chart.get_state')],
    });
    const index = indexOf(await invoke(broker, { name: 'list_actions' }));

    expect(index.actionCount).toBe(2);
    expect(index.groups).toEqual([
      { prefix: 'backtest', count: 1, actions: ['backtest.run'] },
      { prefix: 'chart', count: 1, actions: ['chart.get_state'] },
    ]);
    expect(index.hint).toContain('query');
    expect(index.hint).toContain('view_action');
    expect(index.client).toEqual({ connected: false, paths: [] });
    expect(index.indicatorEngines).toEqual([]);
  });

  test('query 是正则,匹配名称或标题,命中项带完整参数 schema', async () => {
    const broker = makeBroker({
      host: [
        hostAction('detail.read', { title: '读一个标的的详情' }),
        hostAction('detail.providers', { title: '列出详情数据源' }),
        hostAction('trade.place', { title: '下一张订单' }),
      ],
    });
    const byName = manifestOf(await invoke(broker, { name: 'list_actions', args: { query: '^detail\\.' } }));
    expect(byName.actions.map((action) => action.name)).toEqual(['detail.read', 'detail.providers']);
    expect(byName.actions[0]?.args).toEqual({ type: 'object' });
    // 清单里只有元数据,执行体不出宿主。
    expect(byName.actions[0]).not.toHaveProperty('run');
    // 标题也参与匹配:agent 不需要知道确切的动作名才能找到能力。
    const byTitle = manifestOf(await invoke(broker, { name: 'list_actions', args: { query: '订单' } }));
    expect(byTitle.actions.map((action) => action.name)).toEqual(['trade.place']);
    // 正则的或与分组也照常工作。
    const byRegex = manifestOf(await invoke(broker, { name: 'list_actions', args: { query: 'detail|trade' } }));
    expect(byRegex.actions.map((action) => action.name)).toEqual(['detail.read', 'detail.providers', 'trade.place']);
    // 没有命中时是一份空清单,而不是把全部动作倒出来;并给下一步提示。
    const none = manifestOf(await invoke(broker, { name: 'list_actions', args: { query: 'zzz' } }));
    expect(none.actions).toEqual([]);
    expect(none.hint).toContain('正则');
  });

  test('query 不是合法正则时回 bad-args,并给出形状', async () => {
    const broker = makeBroker({ host: [hostAction('detail.read')] });
    const invalid = expectCode(await invoke(broker, { name: 'list_actions', args: { query: '[' } }), 'bad-args');
    expect(invalid.message).toContain('正则');
    expectCode(await invoke(broker, { name: 'list_actions', args: { query: 42 } }), 'bad-args');
  });

  test('清单超预算时降级为名字+标题并明说用 query,而不是静默截断', async () => {
    const bulkArgs = { type: 'object', description: 'x'.repeat(400) };
    const host = Array.from({ length: 80 }, (_, index) =>
      hostAction(`bulk.${index}`, { args: bulkArgs }));
    const broker = makeBroker({ host });
    const result = await invoke(broker, { name: 'list_actions', args: { query: '^bulk\\.' } });
    if (!result.ok) throw new Error(result.message);
    const body = result.result as {
      actions: Array<Record<string, unknown>>;
      hint?: string;
    };
    // 一条不少:名字与标题仍在,参数 schema 摘掉并指向 query。
    expect(body.actions).toHaveLength(80);
    expect(body.actions[0]?.['name']).toBe('bulk.0');
    expect(body.actions[0]).not.toHaveProperty('args');
    expect(body.hint).toContain('query');
  });

  test('有客户端面时带上 connected 与 paths', async () => {
    const face: ClientFace = {
      connected: () => true,
      paths: () => ['chart'],
      readyPath: () => undefined,
      actions: () => [],
      indicatorEngines: () => [],
      request: async () => failure('not-implemented', '未接入'),
      navigate: () => {},
      waitReady: async () => true,
    };
    const broker = makeBroker({ face });
    expect(broker.manifest().client).toEqual({ connected: true, paths: ['chart'] });
  });

  test('指标引擎清单来自注入的 provider,缺省为空', async () => {
    const indicatorEngines = (): readonly IndicatorEngineInfo[] => [
      { language: 'pine', side: 'client', incremental: true },
    ];
    expect(makeBroker({ indicatorEngines }).manifest().indicatorEngines).toEqual([
      { language: 'pine', side: 'client', incremental: true },
    ]);
    expect(makeBroker().manifest().indicatorEngines).toEqual([]);
  });
});

describe('view_action(读单条动作定义)', () => {
  const SCRIPT_ACTION = hostAction('chart.run_script', {
    title: '运行 Pine 脚本',
    class: 'display',
    args: {
      type: 'object',
      required: ['source'],
      properties: {
        source: { type: 'string' },
        timeframe: { type: 'string', enum: ['1h', '1d'] },
      },
    },
  });

  test('返回完整定义与调用示例,且不执行动作', async () => {
    const run = vi.fn(async () => 'ran');
    const broker = makeBroker({ host: [{ ...SCRIPT_ACTION, run }] });
    const result = await invoke(broker, {
      name: 'view_action',
      args: { name: 'chart.run_script' },
    });
    if (!result.ok) throw new Error(result.message);
    expect(result.result).toMatchObject({
      name: 'chart.run_script',
      title: '运行 Pine 脚本',
      side: 'host',
      class: 'display',
      args: SCRIPT_ACTION.args,
      example: { name: 'chart.run_script', args: { source: '<string>' } },
    });
    expect(run).not.toHaveBeenCalled();
  });

  test('客户端动作按当前页面自报的清单查;未知动作给出下一步', async () => {
    const broker = makeBroker({ client: [clientAction('watchlist.add')] });
    const found = await invoke(broker, { name: 'view_action', args: { name: 'watchlist.add' } });
    expect(found.ok).toBe(true);
    if (found.ok) expect(found.result).toMatchObject({ name: 'watchlist.add', side: 'client' });

    const missing = await invoke(broker, { name: 'view_action', args: { name: 'nope.nope' } });
    expectCode(missing, 'action-unknown');
    if (!missing.ok) expect(missing.message).toContain('list_actions');
  });

  test('缺动作名回 bad-args,并给出调用形状', async () => {
    const broker = makeBroker();
    const missing = expectCode(await invoke(broker, { name: 'view_action' }), 'bad-args');
    expect(missing.message).toContain('view_action');
    expect(missing.message).toContain('args');
  });

  test('actionDetailOf 不给没有 required 的动作编造示例', () => {
    const detail = actionDetailOf(clientAction('chart.get_state'));
    expect(detail).not.toHaveProperty('example');
  });
});

describe('工具描述', () => {
  test('把 list_actions / view_action 标成元操作,其余 name 是正常动作', () => {
    expect(TOOL_DESCRIPTION).toContain('list_actions');
    expect(TOOL_DESCRIPTION).toContain('view_action');
    expect(TOOL_DESCRIPTION).toContain('元操作');
    expect(TOOL_DESCRIPTION).toContain('正常动作调用');
  });

  test('把注册表注入的分组说明拼到末尾,空值被忽略', () => {
    expect(toolDescriptionWithHints([])).toBe(TOOL_DESCRIPTION);
    const text = toolDescriptionWithHints([' me.token_plan.*:账户与模型 ', '   ']);
    expect(text).toContain(TOOL_DESCRIPTION);
    expect(text).toContain('本部署注入的动作说明');
    expect(text).toContain('me.token_plan.*:账户与模型');
  });
});

describe('dispatch', () => {
  test('未知动作回 action-unknown,且不可重试', async () => {
    const result = expectCode(await makeBroker().dispatch('nope', {}), 'action-unknown');
    expect(result.retryable).toBe(false);
    expect(result.message).toContain('nope');
  });

  test('宿主动作直接执行并带回结果', async () => {
    const broker = makeBroker({ host: [hostAction('echo')] });
    expect(await broker.dispatch('echo', { a: 1 })).toEqual({
      ok: true,
      result: { echo: { a: 1 } },
    });
  });

  test('省略参数时宿主动作收到空对象', async () => {
    const broker = makeBroker({ host: [hostAction('echo')] });
    expect(await broker.dispatch('echo', undefined)).toEqual({
      ok: true,
      result: { echo: {} },
    });
  });

  test('宿主动作抛错被翻译成 script-error,消息里带动作名', async () => {
    const broker = makeBroker({
      host: [hostAction('backtest.run', {
        run: async () => {
          throw new Error('引擎崩了');
        },
      })],
    });
    const result = expectCode(await broker.dispatch('backtest.run', {}), 'script-error');
    expect(result.retryable).toBe(false);
    expect(result.message).toContain('backtest.run');
    expect(result.message).toContain('引擎崩了');
  });

  test('非 Error 的抛出也能翻译', async () => {
    const broker = makeBroker({
      host: [hostAction('backtest.run', {
        run: async () => {
          throw '字符串错误';
        },
      })],
    });
    expect(expectCode(await broker.dispatch('backtest.run', {}), 'script-error').message)
      .toContain('字符串错误');
  });

  test('参数在派发前按动作的 args schema 预校验', async () => {
    const schema = {
      type: 'object',
      required: ['source'],
      properties: {
        source: { type: 'string' },
        last: { type: 'integer', minimum: 1, maximum: 500 },
      },
    };
    const broker = makeBroker({ host: [hostAction('chart.run_script', { args: schema })] });

    expect(expectCode(await broker.dispatch('chart.run_script', {}), 'bad-args').message)
      .toContain('source');
    expect(expectCode(await broker.dispatch('chart.run_script', { source: 1 }), 'bad-args').message)
      .toContain('string');
    expect(expectCode(await broker.dispatch('chart.run_script', { source: 'x', last: 2.5 }), 'bad-args').message)
      .toContain('integer');
    expect(expectCode(await broker.dispatch('chart.run_script', { source: 'x', last: 0 }), 'bad-args').message)
      .toContain('1');
    expect(expectCode(await broker.dispatch('chart.run_script', { source: 'x', last: 501 }), 'bad-args').message)
      .toContain('500');
    expect(await broker.dispatch('chart.run_script', { source: 'x', last: 500 })).toMatchObject({ ok: true });
  });

  test('参数不合 schema 的客户端动作也先回 bad-args', async () => {
    const broker = makeBroker({
      client: [clientAction('chart.run_script', {
        type: 'object',
        required: ['source'],
        properties: { source: { type: 'string' } },
      })],
    });
    expectCode(await broker.dispatch('chart.run_script', {}), 'bad-args');
  });

  test('客户端动作在没有连接时回 client-unavailable(不是 not-implemented)', async () => {
    const broker = makeBroker({ client: [clientAction('chart.get_state')] });
    expectCode(await broker.dispatch('chart.get_state', {}), 'client-unavailable');
  });
});

describe('参数预校验(JSON Schema 子集)', () => {
  test('类型判断覆盖 object/array/string/number/integer/boolean/null', () => {
    const cases: ReadonlyArray<readonly [string, unknown, boolean]> = [
      ['object', { a: 1 }, true],
      ['object', [], false],
      ['array', [], true],
      ['array', {}, false],
      ['string', 'x', true],
      ['string', 1, false],
      ['number', 1.5, true],
      ['number', Number.NaN, false],
      ['integer', 2, true],
      ['integer', 2.5, false],
      ['boolean', true, true],
      ['boolean', 0, false],
      ['null', null, true],
      ['null', undefined, false],
      ['mystery', 1, true],
    ];
    for (const [type, value, passes] of cases) {
      expect(validateArgs({ type }, value) === undefined, `${type} / ${String(value)}`).toBe(passes);
    }
  });

  test('required 缺失时指出路径', () => {
    expect(validateArgs({ type: 'object', required: ['source'] }, {})).toBe('args 缺少 source');
  });

  test('enum、minimum、maximum 都按声明拦截', () => {
    expect(validateArgs({ type: 'string', enum: ['a', 'b'] }, 'c')).toContain('a / b');
    expect(validateArgs({ type: 'number', minimum: 1 }, 0)).toContain('1');
    expect(validateArgs({ type: 'number', maximum: 3 }, 4)).toContain('3');
    expect(validateArgs({ type: 'string', enum: ['a'] }, 'a')).toBeUndefined();
    expect(validateArgs({ type: 'number', minimum: 1, maximum: 3 }, 2)).toBeUndefined();
  });

  test('数组按 items 与长度约束校验,并带下标路径', () => {
    const schema = {
      type: 'array',
      minItems: 1,
      maxItems: 2,
      items: { type: 'string' },
    };
    expect(validateArgs(schema, [])).toContain('至少 1');
    expect(validateArgs(schema, ['a', 'b', 'c'])).toContain('至多 2');
    expect(validateArgs(schema, ['a', 1])).toBe('args[1] 应为 string');
    expect(validateArgs(schema, ['a'])).toBeUndefined();
  });

  test('嵌套对象逐层校验', () => {
    const schema = {
      type: 'object',
      properties: {
        nested: {
          type: 'object',
          required: ['count'],
          properties: { count: { type: 'integer' } },
        },
      },
    };
    expect(validateArgs(schema, { nested: {} })).toBe('args.nested 缺少 count');
    expect(validateArgs(schema, { nested: { count: 1.5 } })).toBe('args.nested.count 应为 integer');
    expect(validateArgs(schema, { nested: { count: 1 } })).toBeUndefined();
  });

  test('不认识/不完整的 schema 一律放行(不把宿主变成第二套 JSON Schema)', () => {
    expect(validateArgs(null as never, {})).toBeUndefined();
    expect(validateArgs({ type: 'object', required: 1, properties: 1 } as never, {})).toBeUndefined();
    expect(validateArgs({ type: 'array', items: [{}] } as never, ['x'])).toBeUndefined();
    expect(validateArgs({ type: 'object', properties: { extra: { type: 'string' } } }, { other: 1 }))
      .toBeUndefined();
  });
});

describe('invoke(工具参数的形状)', () => {
  test('非对象 / 缺 name / name 不是非空字符串都回 bad-args', async () => {
    const broker = makeBroker();
    for (const raw of [null, 'x', 1, [], {}, { name: '' }, { name: 1 }]) {
      expect(expectCode(await invoke(broker, raw), 'bad-args').code).toBe('bad-args');
    }
  });

  test('args 不是对象时回 bad-args', async () => {
    const broker = makeBroker();
    expectCode(await invoke(broker, { name: 'list_actions', args: 'x' }), 'bad-args');
    expectCode(await invoke(broker, { name: 'list_actions', args: [] }), 'bad-args');
    expectCode(await invoke(broker, { name: 'list_actions', args: null }), 'bad-args');
  });

  test('list_actions 是工具内处理的伪动作,不要求注册', async () => {
    const broker = makeBroker();
    const result = await invoke(broker, { name: 'list_actions', args: { auto_open_path: 'invest' } });
    expect(indexOf(result).groups).toEqual([]);
    expect(indexOf(await invoke(broker, { name: 'list_actions' })).groups).toEqual([]);
  });

  test('list_actions 的 auto_open_path 在返回清单前触发导航', async () => {
    const navigate = vi.fn();
    const face: ClientFace = {
      connected: () => true,
      paths: () => ['chart'],
      readyPath: () => 'chart',
      actions: () => [],
      indicatorEngines: () => [],
      request: async () => ({ ok: true, result: null }),
      navigate,
      waitReady: async () => true,
    };
    const broker = makeBroker({ face });
    const manifest = manifestOf(await invoke(broker, {
      name: 'list_actions',
      args: { auto_open_path: 'chart' },
    }));
    expect(manifest.client).toEqual({ connected: true, paths: ['chart'], path: 'chart' });
    expect(navigate).toHaveBeenCalledWith('chart');
  });

  test('具体动作缺省 args 视为空对象', async () => {
    const broker = makeBroker({ host: [hostAction('echo')] });
    expect(await invoke(broker, { name: 'echo' })).toEqual({
      ok: true,
      result: { echo: {} },
    });
  });
});

describe('调用上下文(exec.agent.session.id / header.cwd)', () => {
  test('actionContextOf 只收非空字符串', () => {
    expect(actionContextOf(undefined)).toEqual({});
    expect(actionContextOf({})).toEqual({});
    expect(actionContextOf({ agent: {} })).toEqual({});
    expect(actionContextOf({ agent: { session: {} } })).toEqual({});
    expect(actionContextOf({ agent: { session: { header: { cwd: '' } } } })).toEqual({});
    expect(actionContextOf({ agent: { session: { header: { cwd: 42 } } } })).toEqual({});
    expect(actionContextOf({ agent: { session: { header: { cwd: '/ws/a' } } } }))
      .toEqual({ cwd: '/ws/a' });
  });

  test('actionContextOf 把工具回合的取消信号带进宿主动作', () => {
    const controller = new AbortController();
    expect(actionContextOf({ signal: controller.signal })).toEqual({ signal: controller.signal });
    expect(actionContextOf({ agent: { session: { id: 's1' } }, signal: controller.signal }))
      .toEqual({ sessionId: 's1', signal: controller.signal });
    // 形状不对的信号丢弃;别把任意对象当 AbortSignal 传给审批。
    expect(actionContextOf({ signal: { aborted: true } })).toEqual({});
    expect(actionContextOf({ signal: null })).toEqual({});
  });

  test('actionContextOf 从 session.id 取会话 id,并与 cwd 一起给出', () => {
    expect(actionContextOf({ agent: { session: { id: 'session-a' } } }))
      .toEqual({ sessionId: 'session-a' });
    expect(actionContextOf({ agent: { session: { id: 'session-a', header: { cwd: '/ws/a' } } } }))
      .toEqual({ sessionId: 'session-a', cwd: '/ws/a' });
    // 非法 id 与缺席等价:空串会让宿主去查一个不存在的会话。
    expect(actionContextOf({ agent: { session: { id: '' } } })).toEqual({});
    expect(actionContextOf({ agent: { session: { id: 42 } } })).toEqual({});
    // 注意真实字段是 session.id,不是 header.sessionId —— 后者不存在,不该被采信。
    expect(actionContextOf({ agent: { session: { header: { sessionId: 'nope' } } } } as never))
      .toEqual({});
  });

  test('invoke 把上下文透传给 broker.dispatch', async () => {
    const seen: unknown[] = [];
    const broker = makeBroker({
      host: [hostAction('probe', {
        run: async (_args, context) => {
          seen.push(context);
          return null;
        },
      })],
    });
    expect(await invoke(broker, { name: 'probe' }, { cwd: '/ws/a' })).toEqual({
      ok: true,
      result: null,
    });
    expect(seen).toEqual([{ cwd: '/ws/a' }]);
  });
});

describe('render', () => {
  const expectedText: Readonly<Record<ActionErrorCode, string>> = {
    'bad-args': '参数',
    'action-unknown': '动作',
    'client-unavailable': '页面',
    'ui-not-ready': '页面',
    'unknown-path': '路径',
    timeout: '未知',
    'engine-missing': '引擎',
    'data-unavailable': '行情',
    'script-error': '脚本',
    'strategy-in-use': '另一个会话',
    'stale-revision': '版本',
    superseded: '接管',
    'blocked-session': '前台',
    'not-implemented': '尚未实现',
    'read-only': '只读',
  };

  test('每个失败码都是一行独立、可读的文本', () => {
    for (const [code, text] of Object.entries(expectedText) as Array<[ActionErrorCode, string]>) {
      const line = renderResult(failure(code, `细节-${code}`));
      expect(line).not.toContain('{');
      expect(line).not.toContain('\n');
      expect(line).toContain(code);
      expect(line).toContain(text);
      expect(line).toContain(`细节-${code}`);
    }
  });

  test('业务拒绝渲染成「未完成」,不与工具失败混淆', () => {
    // 订单门/风控/操作权回的是「工具跑完了、事情没成」。
    expect(renderResult({ ok: true, result: { ok: false, code: 'symbol-not-allowed', message: 'BTC/USDT 不在白名单' } }))
      .toBe('未完成(symbol-not-allowed):BTC/USDT 不在白名单');
    expect(renderResult({ ok: true, result: { ok: false } })).toBe('未完成(rejected)');
    // 普通成功仍然带正文：别把 `{ok:true, result:{...}}` 误判成拒绝。
    expect(renderResult({ ok: true, result: { ok: true, value: 1 } })).toContain('完成(');
  });

  test('timeout 说明状态未知,可重试码带出口', () => {
    expect(renderResult(failure('timeout', '没回包'))).toContain('未知');
    expect(renderResult(failure('ui-not-ready', '还没挂载'))).toContain('可重试');
    expect(renderResult(failure('bad-args', '缺字段'))).not.toContain('可重试');
  });

  test('retryable 由码推导,不依赖调用方', () => {
    expect(isRetryable('ui-not-ready')).toBe(true);
    expect(isRetryable('timeout')).toBe(false);
    expect(isRetryable('action-unknown')).toBe(false);
    expect(isRetryable('client-unavailable')).toBe(false);
    // 行情取不到是「过一会儿可能好」,与「这个部署没有这个能力」不是一类。
    expect(isRetryable('data-unavailable')).toBe(true);
    expect(failure('ui-not-ready', 'x')).toMatchObject({ retryable: true });
    expect(failure('timeout', 'x')).toMatchObject({ retryable: false });
  });

  test('成功结果带正文与 revision(如果有)', () => {
    expect(renderResult({ ok: true, result: 1 })).toBe('完成(1)');
    expect(renderResult({ ok: true, result: { a: 1 }, revision: 43 }))
      .toBe('完成(revision 43; {"a":1})');
  });

  test('成功正文有界:超长结果截断并标记', () => {
    const line = renderResult({ ok: true, result: 'x'.repeat(5000) });
    expect(line).toContain('…(已截断)');
    expect(line.length).toBeLessThan(4100);
  });

  test('序列化不了的结果不让渲染抛错', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => renderResult({ ok: true, result: circular })).not.toThrow();
    expect(renderResult({ ok: true, result: circular })).toContain('完成(');
  });
});

describe('registerInvestActionTool', () => {
  test('execute 发一条 action.run 遥测(低基数事实,不含标的/账户)', async () => {
    const definitions: InvestActionToolDefinition[] = [];
    const tools: ToolsLike = {
      register(definition) {
        definitions.push(definition);
        return () => { definitions.length = 0; };
      },
    };
    const broker = makeBroker({ host: [hostAction('backtest.run')] });
    const events: Array<[string, Record<string, unknown>]> = [];
    registerInvestActionTool(tools, broker, {
      telemetry: (name, fields) => { events.push([name, fields]); },
    });
    await definitions[0]!.execute({ name: 'backtest.run' });
    expect(events[0]?.[0]).toBe('action.run');
    expect(events[0]?.[1]).toMatchObject({ action: 'backtest.run', ok: true });
    expect(typeof events[0]?.[1]?.['ms']).toBe('number');
  });

  test('注册时使用调用方给的工具描述', () => {
    const definitions: InvestActionToolDefinition[] = [];
    const tools: ToolsLike = {
      register(definition) {
        definitions.push(definition);
        return () => { definitions.length = 0; };
      },
    };
    registerInvestActionTool(tools, makeBroker(), { description: '自定义描述' });
    expect(definitions[0]?.description).toBe('自定义描述');
  });

  test('注册的定义可执行、可渲染,并返回 disposer', async () => {
    const definitions: InvestActionToolDefinition[] = [];
    const tools: ToolsLike = {
      register(definition) {
        definitions.push(definition);
        return () => {
          definitions.length = 0;
        };
      },
    };
    const broker = makeBroker({ host: [hostAction('backtest.run')] });
    const dispose = registerInvestActionTool(tools, broker);

    expect(definitions).toHaveLength(1);
    const definition = definitions[0]!;
    expect(definition.name).toBe(TOOL_NAME);
    expect(definition.parameters).toMatchObject({ type: 'object', required: ['name'] });
    expect(definition.output.schema).toEqual({ type: 'object' });

    const args = { name: 'list_actions' };
    const ok = await definition.execute(args);
    expect(ok.ok).toBe(true);
    const [block] = definition.output.render(args, ok);
    expect(block).toMatchObject({ type: 'text' });
    expect(block?.type === 'text' ? block.text : '').toContain('完成(');
    // 只有 render 的输出到得了模型:索引正文必须真的在里面。
    expect(block?.type === 'text' ? block.text : '').toContain('backtest.run');
    // 裸调用只回索引,不背参数 schema。
    expect(block?.type === 'text' ? block.text : '').toContain('"groups"');
    expect(block?.type === 'text' ? block.text : '').not.toContain('"args"');
    expect(block?.type === 'text' ? block.text : '').toContain('"connected"');

    const bad = await definition.execute({ name: 'nope' });
    const badBlock = definition.output.render({ name: 'nope' }, bad)[0];
    expect(badBlock?.type === 'text' ? badBlock.text : '').toContain('action-unknown');

    dispose();
    expect(definitions).toHaveLength(0);
  });

  test('chart.screenshot 落盘成 PNG,结果只回路径不回 base64', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-shot-'));
    const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const face: ClientFace = {
      connected: () => true,
      paths: () => ['chart'],
      readyPath: () => 'chart',
      actions: () => [clientAction('chart.screenshot')],
      indicatorEngines: () => [],
      request: async () => ({ ok: true, result: { dataUrl: `data:image/png;base64,${data}` } }),
      navigate: () => {},
      waitReady: async () => true,
    };
    const definitions: InvestActionToolDefinition[] = [];
    const tools: ToolsLike = {
      register(definition) {
        definitions.push(definition);
        return () => {};
      },
    };
    registerInvestActionTool(tools, makeBroker({ client: [clientAction('chart.screenshot')], face }), {
      screenshotDir: dir,
    });
    const definition = definitions[0]!;
    const result = await definition.execute({ name: 'chart.screenshot' });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('预期成功');
    const value = result.result as { path: string; bytes: number };
    expect(value.bytes).toBeGreaterThan(0);
    expect(await readFile(value.path)).toHaveLength(value.bytes);
    const [block] = definition.output.render({ name: 'chart.screenshot' }, result);
    expect(block?.type).toBe('text');
    expect(block?.type === 'text' ? block.text : '').toContain(value.path);
    expect(block?.type === 'text' ? block.text : '').not.toContain(data);
    await rm(dir, { recursive: true, force: true });
  });

  test('截图不是 PNG 或写不进去时给出可读说明', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-shot-'));
    const face: ClientFace = {
      connected: () => true,
      paths: () => ['chart'],
      readyPath: () => 'chart',
      actions: () => [clientAction('chart.screenshot')],
      indicatorEngines: () => [],
      request: async () => ({ ok: true, result: { dataUrl: 'data:image/jpeg;base64,AA' } }),
      navigate: () => {},
      waitReady: async () => true,
    };
    const definitions: InvestActionToolDefinition[] = [];
    const tools: ToolsLike = {
      register(definition) {
        definitions.push(definition);
        return () => {};
      },
    };
    registerInvestActionTool(tools, makeBroker({ client: [clientAction('chart.screenshot')], face }), {
      screenshotDir: dir,
    });
    const definition = definitions[0]!;
    const bad = await definition.execute({ name: 'chart.screenshot' });
    expect(bad.ok).toBe(true);
    expect(bad.ok && bad.result).toMatchObject({ error: expect.stringContaining('PNG') });

    const blocked = join(dir, 'blocked');
    await writeFile(blocked, 'x');
    const good: ClientFace = {
      ...face,
      request: async () => ({
        ok: true,
        result: {
          dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        },
      }),
    };
    const failTools: ToolsLike = { register(item) { definitions.push(item); return () => {}; } };
    registerInvestActionTool(failTools, makeBroker({ client: [clientAction('chart.screenshot')], face: good }), {
      screenshotDir: blocked,
    });
    const failing = definitions[definitions.length - 1]!;
    const failed = await failing.execute({ name: 'chart.screenshot' });
    expect(failed.ok).toBe(true);
    expect(failed.ok && failed.result).toMatchObject({ error: expect.stringContaining('保存失败') });
    await rm(dir, { recursive: true, force: true });
  });

  test('chart.screenshot 落在工具调用方 cwd 的 .dsh/invest/screenshots 下', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'dsh-shot-cwd-'));
    const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const face: ClientFace = {
      connected: () => true,
      paths: () => ['chart'],
      readyPath: () => 'chart',
      actions: () => [clientAction('chart.screenshot')],
      indicatorEngines: () => [],
      request: async () => ({ ok: true, result: { dataUrl: `data:image/png;base64,${data}` } }),
      navigate: () => {},
      waitReady: async () => true,
    };
    const definitions: InvestActionToolDefinition[] = [];
    const tools: ToolsLike = {
      register(definition) {
        definitions.push(definition);
        return () => {};
      },
    };
    // 不传 screenshotDir:目录必须由**这次调用**的 exec cwd 推出来。
    registerInvestActionTool(tools, makeBroker({ client: [clientAction('chart.screenshot')], face }));
    const result = await definitions[0]!.execute(
      { name: 'chart.screenshot' },
      { agent: { session: { header: { cwd } } } },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('预期成功');
    const value = result.result as { path: string; bytes: number };
    expect(value.path.startsWith(join(cwd, '.dsh', 'invest', 'screenshots'))).toBe(true);
    expect(await readFile(value.path)).toHaveLength(value.bytes);
    await rm(cwd, { recursive: true, force: true });
  });

  test('没有 exec cwd 时截图目录回退到 process.cwd', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'dsh-shot-fallback-'));
    vi.spyOn(process, 'cwd').mockReturnValue(cwd);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const face: ClientFace = {
      connected: () => true,
      paths: () => ['chart'],
      readyPath: () => 'chart',
      actions: () => [clientAction('chart.screenshot')],
      indicatorEngines: () => [],
      request: async () => ({ ok: true, result: { dataUrl: `data:image/png;base64,${data}` } }),
      navigate: () => {},
      waitReady: async () => true,
    };
    const definitions: InvestActionToolDefinition[] = [];
    const tools: ToolsLike = {
      register(definition) {
        definitions.push(definition);
        return () => {};
      },
    };
    try {
      registerInvestActionTool(tools, makeBroker({ client: [clientAction('chart.screenshot')], face }));
      const result = await definitions[0]!.execute({ name: 'chart.screenshot' });
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error('预期成功');
      const value = result.result as { path: string };
      expect(value.path.startsWith(join(cwd, '.dsh', 'invest', 'screenshots'))).toBe(true);
      expect(await readFile(value.path)).toHaveLength((result.result as { bytes: number }).bytes);
    } finally {
      vi.restoreAllMocks();
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test('render 的第二个参数才是执行结果(宿主按 render(args, value) 调用)', () => {
    const definitions: InvestActionToolDefinition[] = [];
    const tools: ToolsLike = {
      register(definition) {
        definitions.push(definition);
        return () => {};
      },
    };
    registerInvestActionTool(tools, makeBroker());
    const definition = definitions[0]!;

    const [block] = definition.output.render({ name: 'timeout' }, failure('timeout', '没回包'));
    expect(block?.type === 'text' ? block.text : '').toContain('失败(timeout)');
    expect(block?.type === 'text' ? block.text : '').toContain('状态未知');
    expect(block?.type === 'text' ? block.text : '').not.toContain('undefined');
  });
});

describe('apply 的接线', () => {
  /** 宿主 ctx 的最小替身;inject 照 cordis 的语义只在依赖齐了才跑回调。 */
  function fakeHost(
    services: Record<string, unknown> = {},
    options: { withoutTools?: boolean } = {},
  ): {
    ctx: unknown;
    routes: Array<{ kind: string; path: string }>;
    tools: InvestActionToolDefinition[];
    cleanups: Array<() => void>;
    toolDisposals: () => number;
    fire: (name: string, payload?: unknown) => void;
  } {
    const routes: Array<{ kind: string; path: string }> = [];
    const tools: InvestActionToolDefinition[] = [];
    const cleanups: Array<() => void> = [];
    const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
    let toolDisposals = 0;
    // 默认 tools 服务把注册结果记进 tools,disposer 真的可观察 —— 否则
    // 「有没有注册 / 有没有清理」两条断言都是空的。
    const toolsService = {
      register(definition: InvestActionToolDefinition) {
        tools.push(definition);
        return () => {
          toolDisposals += 1;
          const index = tools.indexOf(definition);
          if (index >= 0) tools.splice(index, 1);
        };
      },
    };
    const available: Record<string, unknown> = {
      webServer: {
        register(route: { kind: string; path: string }) {
          routes.push(route);
          return () => {};
        },
      },
      ...(options.withoutTools === true ? {} : { tools: toolsService }),
      ...services,
    };
    const ctx = {
      effect(fn: () => (() => void) | void) {
        const off = fn();
        if (typeof off === 'function') cleanups.push(off);
      },
      get(name: string) {
        return available[name];
      },
      on(name: string, listener: (...args: unknown[]) => void) {
        const list = listeners.get(name) ?? [];
        list.push(listener);
        listeners.set(name, list);
        return () => {
          const current = listeners.get(name);
          if (current === undefined) return;
          const index = current.indexOf(listener);
          if (index >= 0) current.splice(index, 1);
        };
      },
      inject(
        deps: readonly string[],
        fn: (injected: { get(name: string): unknown }) => unknown,
      ) {
        if (deps.every((dep) => available[dep] !== undefined)) {
          fn({ get: (name) => available[name] });
        }
        return { dispose() {} };
      },
    };
    return {
      ctx,
      routes,
      tools,
      cleanups,
      toolDisposals: () => toolDisposals,
      fire(name, payload) {
        for (const listener of [...(listeners.get(name) ?? [])]) listener(payload);
      },
    };
  }

  beforeEach(() => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('第一个 agent 创建时重注册一次,给后加载的归因钩子补记录', () => {
    const host = fakeHost();
    apply(host.ctx as never);
    expect(host.tools).toHaveLength(1);
    const boot = host.tools[0]!;

    host.fire('agent/created', { agent: {} });
    expect(host.toolDisposals()).toBe(1);
    expect(host.tools).toHaveLength(1);
    expect(host.tools[0]).not.toBe(boot);

    /* 一次性:后续 agent 不再把工具摘下来又装回去。 */
    const afterFirst = host.tools[0]!;
    host.fire('agent/created', { agent: {} });
    expect(host.tools[0]).toBe(afterFirst);

    /* 清理链释放的是重注册之后的那一份。 */
    host.cleanups.at(-1)?.();
    expect(host.tools).toHaveLength(0);
  });

  test('插件详情页开关关闭时不注册,切换后按新值补注册/撤注册', () => {
    let enabled = false;
    const config = { injectInvestAction: { get: () => enabled } };
    const host = fakeHost();
    apply(host.ctx as never, config as never);

    expect(host.tools).toHaveLength(0);
    host.fire('agent/created', { agent: {} });
    expect(host.tools).toHaveLength(0);

    enabled = true;
    host.fire('loader/volatile-update', [['injectInvestAction']]);
    expect(host.tools).toHaveLength(1);

    enabled = false;
    host.fire('loader/volatile-update', [['injectInvestAction']]);
    expect(host.tools).toHaveLength(0);
    expect(host.toolDisposals()).toBe(1);
  });

  test('tools 服务到场时注册 invest_action,并接上清单', async () => {
    const host = fakeHost();

    apply(host.ctx as never);

    expect(host.routes).toHaveLength(1);
    expect(host.tools).toHaveLength(1);
    expect(host.tools[0]!.name).toBe(TOOL_NAME);
    const result = await host.tools[0]!.execute({ name: 'list_actions' });
    const index = indexOf(result);
    // 回测是 apply 自带的宿主动作:没有页面时也必须在索引里。
    // 顺序不是契约(登记的先后),所以只钉「该在的都在、且没有重名」。
    const names = indexedNames(index);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(expect.arrayContaining([
      'account.list', 'account.status', 'account.create', 'strategy.list', 'strategy.status',
      'strategy.create', 'strategy.update', 'strategy.attach', 'strategy.detach',
      'executor.list', 'risk.list', 'reconcile.list', 'portfolio.list', 'portfolio.status',
      'allocation.list', 'allocation.replace', 'network.egress_ip', 'backtest.run',
      'detail.read', 'detail.providers',
    ]));
    expect(index.client).toEqual({ connected: false, paths: [] });
    expect(index.indicatorEngines).toEqual([]);

    // agent 的典型用法:query 一个域,拿回这一组的完整 schema。
    const executor = manifestOf(await host.tools[0]!.execute({
      name: 'list_actions',
      args: { query: 'executor' },
    }));
    expect(executor.actions.map((action) => action.name)).toEqual(
      expect.arrayContaining(['executor.list', 'executor.create']),
    );
    expect(executor.actions.find((action) => action.name === 'executor.list')?.args)
      .toBeDefined();

    // 清理链是最后注册的那条 effect(回测动作的注册在它前面)。
    host.cleanups.at(-1)?.();
    expect(host.toolDisposals()).toBe(1);
    expect(host.tools).toHaveLength(0);
  });

  test('裸索引装下全部动作名;query 结果按清单自己的预算渲染', async () => {
    const host = fakeHost();
    apply(host.ctx as never);
    const tool = host.tools[0]!;

    // 裸调用:索引很小,连尾部动作名也在,不会被 4000 字符的普通预算截掉。
    const indexArgs = { name: 'list_actions' };
    const indexResult = await tool.execute(indexArgs);
    const [indexBlock] = tool.output.render(indexArgs, indexResult);
    const indexText = indexBlock?.type === 'text' ? indexBlock.text : '';
    expect(indexText).toContain('"groups"');
    expect(indexText).not.toContain('已截断');
    expect(indexText).toContain('detail.read');
    expect(indexText).toContain('download.markets');

    // query:整组完整 schema 超过普通结果的 4000 字符,但清单有自己的预算。
    const queryArgs = { name: 'list_actions', args: { query: 'strategy|executor' } };
    const queryResult = await tool.execute(queryArgs);
    const [queryBlock] = tool.output.render(queryArgs, queryResult);
    const queryText = queryBlock?.type === 'text' ? queryBlock.text : '';
    expect(queryText.length).toBeGreaterThan(4000);
    expect(queryText).not.toContain('已截断');
    expect(queryText).toContain('"args"');
    host.cleanups.at(-1)?.();
  });

  test('trading action resolves the workspace runtime on demand', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-invest-wiring-'));
    const previous = process.env.DSH_INVEST_WORKSPACE;
    process.env.DSH_INVEST_WORKSPACE = root;
    try {
      const host = fakeHost();
      apply(host.ctx as never);
      const result = await host.tools[0]!.execute({ name: 'account.list' });
      expect(result).toMatchObject({ ok: true, result: { items: [], revision: 0 } });
    } finally {
      if (previous === undefined) delete process.env.DSH_INVEST_WORKSPACE;
      else process.env.DSH_INVEST_WORKSPACE = previous;
      await rm(root, { recursive: true, force: true });
    }
  });

  test('apply tolerates an agents service for wake-up', () => {
    const host = fakeHost({
      agents: { get: () => ({ status: 'idle', followup() {}, steer() {} }) },
      approval: { async request() { return 'unavailable'; } },
      userQuestions: { async ask() { return { answers: [] }; } },
    });
    expect(() => apply(host.ctx as never)).not.toThrow();
  });

  test('apply 提供 investRiskRules 注册表', () => {
    const host = fakeHost();
    const provided = new Map<string, unknown>();
    const ctx = {
      ...(host.ctx as Record<string, unknown>),
      provide(name: string, value: unknown) { provided.set(name, value); },
    };
    apply(ctx as never);
    expect(provided.has('investRiskRules')).toBe(true);
    expect(provided.has('investIndicatorEngines')).toBe(true);
    expect(provided.has('investSources')).toBe(false);
    expect(provided.has('investExecutors')).toBe(false);
  });

  test('tools 服务缺席时不抛错,路由照常注册', () => {
    const host = fakeHost({}, { withoutTools: true });
    expect(() => apply(host.ctx as never)).not.toThrow();
    expect(host.tools).toHaveLength(0);
    expect(host.routes).toHaveLength(1);
  });

  test('tools 形状不符时降级,不抛错', () => {
    const host = fakeHost({ tools: {} });
    expect(() => apply(host.ctx as never)).not.toThrow();
    expect(host.tools).toHaveLength(0);
  });

  test('tools.register 抛错时 apply 不抛错(工具接线失败不挡住插件)', () => {
    const host = fakeHost({
      tools: {
        register() {
          throw new Error('tool conflict');
        },
      },
    });
    expect(() => apply(host.ctx as never)).not.toThrow();
    expect(host.routes).toHaveLength(1);
  });
});

test('补充文档只补动作没声明的字段，动作自己写的优先', async () => {
  const { actionInfo } = await import('../../../src/shared/actions.ts');
  const info = actionInfo({
    name: 'executor.snapshot', side: 'host', title: '读执行会话的完整视图',
    idempotency: 'pure', args: { type: 'object' },
    async run() { return undefined; },
  });
  expect(info.returns).toBeTruthy();
  expect(info.links).toContain('executor.actions');
  /* 动作自己写了 examples 时不被表覆盖 */
  const own = actionInfo({
    name: 'executor.snapshot', side: 'host', title: 'x', idempotency: 'pure',
    args: { type: 'object' }, examples: [{ mine: 1 }],
    async run() { return undefined; },
  });
  expect(own.examples).toEqual([{ mine: 1 }]);
});
