// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { InvestActionInfo } from 'dsh-invest';
import { expect, it } from 'vitest';

import { commandOf, findAction, flagSpecsOf, hostActions } from '../src/manifest.ts';

/** 只造投影需要的字段;执行体、超时之类与命令面无关。 */
function action(
  name: string,
  args: Record<string, unknown> = { type: 'object', properties: {} },
  side: 'host' | 'client' = 'host',
): InvestActionInfo {
  return { name, side, title: name, args, idempotency: 'pure' };
}

it('只投影宿主动作:客户端动作不在这台机器上执行', () => {
  const actions = [action('account.list'), action('chart.render', undefined, 'client')];
  expect(hostActions(actions).map((one) => one.name)).toEqual(['account.list']);
});

it('多点号动作投影成「组 + 剩下的原样」', () => {
  expect(commandOf(action('session.unknown.resolve'))).toEqual({ group: 'session', verb: 'unknown.resolve' });
  expect(commandOf(action('account.list'))).toEqual({ group: 'account', verb: 'list' });
  expect(commandOf(action('strategy.signal.remove'))).toEqual({ group: 'strategy', verb: 'signal.remove' });
});

it('无点号动作没有命令投影（只能走 call，免得撞内置命令）', () => {
  expect(commandOf(action('pause'))).toBeUndefined();
});

it('findAction 按投影匹配，不按动作原名', () => {
  const actions = [action('session.unknown.resolve'), action('account.list'), action('pause')];
  expect(findAction(actions, 'session', 'unknown.resolve')?.name).toBe('session.unknown.resolve');
  expect(findAction(actions, 'account', 'list')?.name).toBe('account.list');
  expect(findAction(actions, 'session', 'unknown')).toBeUndefined();
});

it('--symbols 与 --executor-session-id 从 schema 生成，必填可查', () => {
  const specs = flagSpecsOf(
    action('x.y', {
      type: 'object',
      required: ['executorSessionId'],
      properties: { executorSessionId: { type: 'string' }, symbols: { type: 'array' } },
    }),
  );
  expect(specs).toEqual([
    { arg: 'executorSessionId', flag: 'executor-session-id', required: true, type: 'string' },
    { arg: 'symbols', flag: 'symbols', required: false, type: 'array' },
  ]);
});

it('只有 camelCase 边界变成连字符', () => {
  const specs = flagSpecsOf(
    action('x.y', {
      type: 'object',
      properties: {
        accountId: { type: 'string' },
        maxItems: { type: 'integer' },
        strategy: { type: 'string' },
      },
    }),
  );
  expect(specs.map((spec) => spec.flag)).toEqual(['account-id', 'max-items', 'strategy']);
});

it('enum 与 type 原样带出；保留名不在这里排除', () => {
  const specs = flagSpecsOf(
    action('x.y', {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['paper', 'live'] },
        json: { type: 'boolean' },
      },
    }),
  );
  expect(specs).toEqual([
    { arg: 'mode', flag: 'mode', required: false, type: 'string', values: ['paper', 'live'] },
    { arg: 'json', flag: 'json', required: false, type: 'boolean' },
  ]);
});

it('没有 properties 的动作没有开关', () => {
  expect(flagSpecsOf(action('x.y', { type: 'object' }))).toEqual([]);
});
