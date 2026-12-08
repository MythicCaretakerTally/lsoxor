import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { InvestActionInfo } from 'dsh-invest';
import { afterEach, expect, it } from 'vitest';

import { buildActionArgs, parseGlobal, RESERVED_FLAGS, type GlobalFlags } from '../src/flags.ts';

function action(
  name: string,
  args: Record<string, unknown> = { type: 'object', properties: {} },
): InvestActionInfo {
  return { name, side: 'host', title: name, args, idempotency: 'pure' };
}

type ParseResult = ReturnType<typeof parseGlobal>;
type BuildResult = ReturnType<typeof buildActionArgs>;

function globalsOf(parsed: ParseResult): GlobalFlags {
  if ('error' in parsed) throw new Error(`预期解析成功，实际报错：${parsed.error}`);
  return parsed.globals;
}

function errorOf(result: ParseResult | BuildResult): string {
  if ('error' in result) return result.error;
  throw new Error('预期报错，实际成功');
}

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempFile(name: string, text: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-invest-cli-'));
  tempDirs.push(dir);
  const file = join(dir, name);
  writeFileSync(file, text);
  return file;
}

// ── parseGlobal ──────────────────────────────────────────────────────────

it('缺省值：profile=web、start-timeout=30s、布尔全关', () => {
  const parsed = parseGlobal(['version']);
  expect(parsed).toMatchObject({ command: ['version'], raw: [] });
  expect(globalsOf(parsed)).toMatchObject({
    profile: 'web',
    startTimeoutMs: 30000,
    json: false,
    help: false,
    noSpawn: false,
    keep: false,
    verbose: false,
    quiet: false,
  });
});

it('全局开关可以出现在动作参数前后，动作参数保持顺序', () => {
  const parsed = parseGlobal(['account', 'list', '--json', '--limit', '5', '--verbose']);
  expect(parsed).toMatchObject({ command: ['account', 'list'], raw: ['--limit', '5'] });
  expect(globalsOf(parsed).json).toBe(true);
  expect(globalsOf(parsed).verbose).toBe(true);
});

it('全局开关也能出现在命令路径之前', () => {
  const parsed = parseGlobal(['--json', '--profile', 'dev', 'account', 'list']);
  expect(parsed).toMatchObject({ command: ['account', 'list'], raw: [] });
  expect(globalsOf(parsed)).toMatchObject({ json: true, profile: 'dev' });
});

it('-- 之后一律进 raw，连全局开关也不认', () => {
  const parsed = parseGlobal(['account', 'list', '--', '--json', '--limit', '5']);
  expect(parsed).toMatchObject({
    command: ['account', 'list'],
    raw: ['--json', '--limit', '5'],
  });
  expect(globalsOf(parsed).json).toBe(false);
});

it('--flag=value 与 -h 两种写法都收', () => {
  const parsed = parseGlobal(['--profile=dev', '--timeout=1500', '--start-timeout', '7', '-h', 'list']);
  expect(parsed).toMatchObject({ command: ['list'], raw: [] });
  expect(globalsOf(parsed)).toMatchObject({
    profile: 'dev',
    timeoutMs: 1500,
    startTimeoutMs: 7,
    help: true,
  });
});

it('--fields 按逗号拆开', () => {
  expect(globalsOf(parseGlobal(['list', '--fields', 'id, name ,'])).fields).toEqual(['id', 'name']);
});

it('--args 与 --session-id 留在 raw 里，交给 buildActionArgs', () => {
  const parsed = parseGlobal([
    'call',
    'strategy.attach',
    '--args',
    '{"sessionId":"s1"}',
    '--session-id',
    's1',
  ]);
  expect(parsed).toMatchObject({
    command: ['call', 'strategy.attach'],
    raw: ['--args', '{"sessionId":"s1"}', '--session-id', 's1'],
  });
});

it('全局开关缺值或数字不合法时报错', () => {
  expect(errorOf(parseGlobal(['--profile']))).toContain('--profile');
  expect(errorOf(parseGlobal(['list', '--start-timeout']))).toContain('--start-timeout');
  expect(errorOf(parseGlobal(['--start-timeout', 'soon', 'list']))).toContain('--start-timeout');
});

// ── buildActionArgs：类型映射 ────────────────────────────────────────────

it('布尔、数字、枚举、对象（@file）、--args 互斥', () => {
  const spec = action('x.y', {
    type: 'object',
    properties: {
      dry: { type: 'boolean' },
      qty: { type: 'number' },
      mode: { type: 'string', enum: ['paper', 'live'] },
    },
  });
  expect(buildActionArgs(spec, ['--dry', '--qty', '3', '--mode', 'paper'])).toEqual({
    args: { dry: true, qty: 3, mode: 'paper' },
  });
  expect(buildActionArgs(spec, ['--no-dry'])).toEqual({ args: { dry: false } });
  expect(buildActionArgs(spec, ['--args', '{"qty":1}', '--qty', '2'])).toMatchObject({
    error: expect.stringContaining('互斥'),
  });
  // 互斥先于逐字段校验：`--nope` 本身也不认识，但"两种写法同时给"更应该先说。
  expect(buildActionArgs(spec, ['--args', '{"qty":1}', '--nope', '2'])).toMatchObject({
    error: expect.stringContaining('互斥'),
  });
});

it('布尔也接受 --flag=false', () => {
  const spec = action('x.y', { properties: { dry: { type: 'boolean' } } });
  expect(buildActionArgs(spec, ['--dry=false'])).toEqual({ args: { dry: false } });
  expect(buildActionArgs(spec, ['--dry=true'])).toEqual({ args: { dry: true } });
  expect(errorOf(buildActionArgs(spec, ['--dry=maybe']))).toContain('--dry');
});

it('number 拒绝 NaN，integer 拒绝小数', () => {
  const spec = action('x.y', { properties: { qty: { type: 'number' }, n: { type: 'integer' } } });
  expect(buildActionArgs(spec, ['--qty', '3.5', '--n', '3'])).toEqual({ args: { qty: 3.5, n: 3 } });
  expect(errorOf(buildActionArgs(spec, ['--qty', 'abc']))).toContain('--qty');
  expect(errorOf(buildActionArgs(spec, ['--n', '3.5']))).toContain('--n');
});

it('枚举之外的值本地就报错', () => {
  const spec = action('x.y', { properties: { mode: { type: 'string', enum: ['paper', 'live'] } } });
  expect(buildActionArgs(spec, ['--mode', 'paper'])).toEqual({ args: { mode: 'paper' } });
  expect(errorOf(buildActionArgs(spec, ['--mode', 'demo']))).toContain('demo');
});

it('数组既接受重复开关也接受逗号分隔', () => {
  const spec = action('x.y', { properties: { symbols: { type: 'array' } } });
  expect(buildActionArgs(spec, ['--symbols', 'BTC', '--symbols', 'ETH,SOL'])).toEqual({
    args: { symbols: ['BTC', 'ETH', 'SOL'] },
  });
  expect(buildActionArgs(spec, ['--symbols', 'BTC,ETH'])).toEqual({
    args: { symbols: ['BTC', 'ETH'] },
  });
  expect(buildActionArgs(spec, ['--symbols', '["BTC","ETH"]'])).toEqual({
    args: { symbols: ['BTC', 'ETH'] },
  });
});

it('对象接受内联 JSON 或 @file', () => {
  const spec = action('x.y', { properties: { config: { type: 'object' } } });
  expect(buildActionArgs(spec, ['--config', '{"k":1}'])).toEqual({ args: { config: { k: 1 } } });

  const file = tempFile('config.json', '{"from":"file"}');
  expect(buildActionArgs(spec, ['--config', `@${file}`])).toEqual({
    args: { config: { from: 'file' } },
  });
});

it('@file 读不到时报错里带路径', () => {
  const spec = action('x.y', { properties: { config: { type: 'object' } } });
  const missing = join(tmpdir(), 'dsh-invest-cli-不存在.json');
  expect(errorOf(buildActionArgs(spec, ['--config', `@${missing}`]))).toContain(missing);
});

// ── buildActionArgs：校验与逃生门 ────────────────────────────────────────

it('必填缺失时一次列全', () => {
  const spec = action('x.y', {
    type: 'object',
    required: ['executorSessionId', 'mode'],
    properties: { executorSessionId: { type: 'string' }, mode: { type: 'string' }, tail: { type: 'number' } },
  });
  const error = errorOf(buildActionArgs(spec, ['--tail', '1']));
  expect(error).toContain('--executor-session-id');
  expect(error).toContain('--mode');
  expect(error).not.toContain('--tail');
});

it('未知开关报错并列出可接受的参数', () => {
  const spec = action('x.y', { properties: { executorSessionId: { type: 'string' } } });
  const error = errorOf(buildActionArgs(spec, ['--limit', '5']));
  expect(error).toContain('--limit');
  expect(error).toContain('--executor-session-id');
});

it('值开关的下一个 token 是另一个开关时，报缺少值而不是吞掉它', () => {
  const spec = action('x.y', {
    properties: { strategyId: { type: 'string' }, mode: { type: 'string' } },
  });
  const result = buildActionArgs(spec, ['--strategy-id', '--mode', 'paper']);
  expect(errorOf(result)).toContain('缺少值');
  expect('args' in result).toBe(false);
  // 字面值确实以 -- 开头时，等号写法是逃生门。
  expect(buildActionArgs(spec, ['--strategy-id=--mode'])).toEqual({
    args: { strategyId: '--mode' },
  });
});

it('必填参数是保留名时，错误里指明走 --args', () => {
  const spec = action('x.y', {
    type: 'object',
    required: ['json'],
    properties: { json: { type: 'boolean' } },
  });
  const error = errorOf(buildActionArgs(spec, []));
  expect(error).toContain('--json');
  expect(error).toContain('--args');
});

it('未知开关的可接受参数清单里，保留名标注走 --args', () => {
  const spec = action('x.y', {
    type: 'object',
    properties: { json: { type: 'boolean' }, executorSessionId: { type: 'string' } },
  });
  const error = errorOf(buildActionArgs(spec, ['--nope']));
  expect(error).toContain('--json（请用 --args 传）');
  expect(error).toContain('--executor-session-id');
});

it('参数名与全局开关同名时报错并指向 --args', () => {
  expect(RESERVED_FLAGS).toContain('json');
  const spec = action('x.y', { properties: { json: { type: 'boolean' } } });
  expect(errorOf(buildActionArgs(spec, ['--json']))).toContain('--args');

  const requiredSpec = action('x.y', {
    type: 'object',
    required: ['json'],
    properties: { json: { type: 'boolean' } },
  });
  expect(errorOf(buildActionArgs(requiredSpec, ['--json']))).toContain('--args');
});

it('sessionId 永不成为开关，只能走 --args', () => {
  const spec = action('strategy.attach', {
    type: 'object',
    required: ['strategyId'],
    properties: { strategyId: { type: 'string' }, sessionId: { type: 'string' } },
  });
  expect(errorOf(buildActionArgs(spec, ['--strategy-id', 's1', '--session-id', 'other']))).toContain('--args');
  expect(RESERVED_FLAGS).toContain('session-id');
  expect(
    buildActionArgs(spec, ['--args', '{"strategyId":"s1","sessionId":"other"}']),
  ).toEqual({ args: { strategyId: 's1', sessionId: 'other' } });
});

it('--args 原样吃下 JSON 对象，不再做逐字段校验', () => {
  const spec = action('x.y', { required: ['executorSessionId'], properties: { executorSessionId: { type: 'string' } } });
  expect(buildActionArgs(spec, ['--args', '{"anything":1}'])).toEqual({ args: { anything: 1 } });
});

it('--args 不是 JSON 对象时报错', () => {
  const spec = action('x.y');
  expect(errorOf(buildActionArgs(spec, ['--args', 'nope']))).toContain('JSON');
  expect(errorOf(buildActionArgs(spec, ['--args', '[]']))).toContain('对象');
  expect(errorOf(buildActionArgs(spec, ['--args']))).toContain('--args');
});

it('--timeout 0 不是"不设上限"，而是"立刻超时" —— 直接拒绝', () => {
  const zero = parseGlobal(['--timeout', '0', 'list']);
  expect(zero).toMatchObject({ error: expect.stringContaining('正毫秒数') });
  // 负数用 `=` 形式才走得到值校验（空格形式会被"下一个 token 是开关"提前挡掉）。
  const negative = parseGlobal(['--timeout=-1', 'list']);
  expect(negative).toMatchObject({ error: expect.stringContaining('正毫秒数') });
  // start-timeout 0 仍然合法：它的语义是"不等宿主起来"。
  expect(parseGlobal(['--start-timeout', '0', 'list'])).not.toMatchObject({ error: expect.anything() });
});
