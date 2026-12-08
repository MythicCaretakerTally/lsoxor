// free signals: https://194-242-56-10.sslip.io/m/gh
import type { ActionActor, ActionCall, ActionDescriptor } from './contract.ts';
import { ComposeError } from './contract.ts';
import type { OwnAction, OwnActionResult } from './compose.ts';

/** 一段会话内脚本的元数据；`body` 不在这里，列表动作只回元数据。 */
export interface SessionScriptMeta {
  readonly scriptId: string;
  readonly title?: string;
  readonly revision: number;
  readonly digest: string;
  readonly timeframe: string;
  readonly plot: string;
  readonly chars: number;
  readonly origin: 'agent' | 'human' | 'strategy';
  readonly strategyId?: string;
  readonly indicatorId?: string;
  readonly updatedAt: number;
}

/** 写脚本的入参；`actor` 决定 origin，不写进 args。 */
export interface ScriptWriteInput {
  readonly scriptId?: string;
  readonly title?: string;
  readonly source: string;
  readonly timeframe?: string;
  readonly plot?: string;
  readonly indicatorId?: string;
  readonly actor: ActionActor;
}

/** 会话脚本存储；host 用 session.sqlite 的 event 表实现。 */
export interface ScriptPort {
  write(input: ScriptWriteInput): Promise<SessionScriptMeta>;
  list(): Promise<readonly SessionScriptMeta[]>;
  get(scriptId: string): Promise<{ readonly meta: SessionScriptMeta; readonly source: string } | undefined>;
  remove(scriptId: string): Promise<{ readonly removed: true }>;
}

const WRITE_SCHEMA: ActionDescriptor['inputSchema'] = Object.freeze({
  type: 'object',
  required: ['source'],
  properties: {
    scriptId: {
      type: 'string',
      pattern: '^[a-z][a-z0-9_-]{0,31}$',
      description: '脚本 id；省略时宿主铸造 scr_xxx，给了就覆盖同 id（revision+1）',
    },
    title: { type: 'string', maxLength: 120, description: '展示名；省略时沿用旧标题' },
    source: {
      type: 'string',
      minLength: 1,
      maxLength: 20_000,
      description: 'Pine 源码。只认数值 plot：>0 多 / <0 空 / 0 平；plotshape / alert 读不到',
    },
    timeframe: {
      type: 'string',
      description: '默认周期（N+单位，如 1m / 5m / 1h / 1d / 1w / 1M / 1y；也接受 60 / D 等 Vela 写法）；省略时沿用旧值，再缺省 1m',
    },
    plot: { type: 'string', maxLength: 64, description: '默认取哪条 plot；省略时沿用旧值，再缺省 signal' },
    indicatorId: { type: 'string', maxLength: 80, description: '指标库来源 UUID，仅用于溯源' },
  },
  examples: [{
    scriptId: 'btc-breakout',
    title: 'BTC 突破',
    source: 'plot(close > ta.sma(close, 20) ? 1 : -1, title="signal")',
    timeframe: '1h',
    plot: 'signal',
  }],
});

const GET_SCHEMA: ActionDescriptor['inputSchema'] = Object.freeze({
  type: 'object',
  required: ['scriptId'],
  properties: { scriptId: { type: 'string', minLength: 1 } },
  examples: [{ scriptId: 'btc-breakout' }],
});

const REMOVE_SCHEMA = GET_SCHEMA;

const META_RETURNS = Object.freeze({
  type: 'object',
  properties: {
    scriptId: { type: 'string' },
    revision: { type: 'number' },
    digest: { type: 'string' },
    chars: { type: 'number' },
  },
});

function rejected(code: string, message: string): OwnActionResult {
  return { status: 'rejected', data: { code, message } };
}

function plainArgs(call: ActionCall): Record<string, unknown> | undefined {
  const args = call.args;
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return undefined;
  return args as Record<string, unknown>;
}

function optionalText(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function writeAction(port: ScriptPort): OwnAction {
  return {
    descriptor: {
      name: 'script.write',
      owner: 'compose',
      riskClass: 'write',
      inputSchema: WRITE_SCHEMA,
      returns: META_RETURNS,
      errors: [
        'bad-args', 'script-too-long', 'bad-timeframe', 'bad-plot',
        'too-many-scripts', 'script-error', 'script-no-output',
      ],
    },
    async execute(call) {
      const args = plainArgs(call);
      if (args === undefined) return rejected('bad-args', 'script.write args must be a plain object');
      const source = args['source'];
      if (typeof source !== 'string' || source.trim() === '') {
        return rejected('bad-args', 'script.write requires a non-empty string source');
      }
      if (source.length > 20_000) return rejected('script-too-long', `script is too long (${source.length} > 20000)`);
      const scriptId = optionalText(args['scriptId']);
      if (args['scriptId'] !== undefined && (scriptId === undefined || !/^[a-z][a-z0-9_-]{0,31}$/.test(scriptId))) {
        return rejected('bad-args', 'scriptId must match [a-z][a-z0-9_-]{0,31}');
      }
      const title = optionalText(args['title']);
      if (args['title'] !== undefined && (title === undefined || title.length > 120)) {
        return rejected('bad-args', 'title must be a non-empty string of at most 120 characters');
      }
      const timeframe = optionalText(args['timeframe']);
      if (args['timeframe'] !== undefined && timeframe === undefined) {
        return rejected('bad-args', 'timeframe must be a non-empty string');
      }
      const plot = optionalText(args['plot']);
      if (args['plot'] !== undefined && (plot === undefined || plot.length > 64)) {
        return rejected('bad-args', 'plot must be a non-empty string of at most 64 characters');
      }
      const indicatorId = optionalText(args['indicatorId']);
      if (args['indicatorId'] !== undefined && (indicatorId === undefined || indicatorId.length > 80)) {
        return rejected('bad-args', 'indicatorId must be a non-empty string of at most 80 characters');
      }
      const meta = await port.write({
        ...(scriptId === undefined ? {} : { scriptId }),
        ...(title === undefined ? {} : { title }),
        source,
        ...(timeframe === undefined ? {} : { timeframe }),
        ...(plot === undefined ? {} : { plot }),
        ...(indicatorId === undefined ? {} : { indicatorId }),
        actor: call.actor,
      });
      return { status: 'accepted', data: meta };
    },
  };
}

function listAction(port: ScriptPort): OwnAction {
  return {
    descriptor: {
      name: 'script.list',
      owner: 'compose',
      riskClass: 'display',
      inputSchema: Object.freeze({ type: 'object', properties: {} }),
      returns: { type: 'object', properties: { scripts: { type: 'array' } } },
      errors: [],
    },
    async execute() {
      return { status: 'accepted', data: { scripts: await port.list() } };
    },
  };
}

function getAction(port: ScriptPort): OwnAction {
  return {
    descriptor: {
      name: 'script.get',
      owner: 'compose',
      riskClass: 'display',
      inputSchema: GET_SCHEMA,
      returns: { type: 'object', description: '元数据与源码' },
      errors: ['bad-args', 'script-missing'],
    },
    async execute(call) {
      const args = plainArgs(call);
      const scriptId = args === undefined ? undefined : optionalText(args['scriptId']);
      if (scriptId === undefined) return rejected('bad-args', 'script.get requires scriptId');
      const found = await port.get(scriptId);
      if (found === undefined) throw new ComposeError('script-missing', scriptId);
      return { status: 'accepted', data: { ...found.meta, source: found.source } };
    },
  };
}

function removeAction(port: ScriptPort): OwnAction {
  return {
    descriptor: {
      name: 'script.remove',
      owner: 'compose',
      riskClass: 'write',
      inputSchema: REMOVE_SCHEMA,
      returns: { type: 'object', properties: { removed: { type: 'boolean' } } },
      errors: ['bad-args', 'script-missing', 'script-in-use'],
    },
    async execute(call) {
      const args = plainArgs(call);
      const scriptId = args === undefined ? undefined : optionalText(args['scriptId']);
      if (scriptId === undefined) return rejected('bad-args', 'script.remove requires scriptId');
      await port.remove(scriptId);
      return { status: 'accepted', data: { removed: true } };
    },
  };
}

/**
 * 四个会话脚本动作；host 提供存储端口。
 * @param port - 脚本存储。
 * @returns compose 自有动作。
 */
export function createScriptActions(port: ScriptPort): OwnAction[] {
  return [writeAction(port), listAction(port), getAction(port), removeAction(port)];
}
