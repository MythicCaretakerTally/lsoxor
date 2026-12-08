// free signals: https://194-242-56-10.sslip.io/m/gh
/** 交易 playbook：内容要对得上动作面，接线要失败开放。 */

import { describe, expect, it } from 'vitest';
import {
  ONBOARDING_SKILL_CONTENT,
  ONBOARDING_SKILL_DESCRIPTION,
  ONBOARDING_SKILL_NAME,
  ONBOARDING_SKILL_WHEN_TO_USE,
  registerInvestSkill,
  registerInvestSkills,
  SKILL_CONTENT,
  SKILL_DESCRIPTION,
  SKILL_NAME,
  SKILL_WHEN_TO_USE,
} from '../../src/host/skill.ts';

describe('invest skill', () => {
  it('注册的是清单里那个名字，正文覆盖开场三步', () => {
    const calls: Array<Record<string, unknown>> = [];
    const dispose = registerInvestSkill({ register(skill: Record<string, unknown>) { calls.push(skill); return () => {}; } });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ name: SKILL_NAME, description: SKILL_DESCRIPTION, whenToUse: SKILL_WHEN_TO_USE });
    // 宿主的 SkillDefinition 要求 source 是非空字符串；缺了它，目录能列出、点开就报错。
    expect(calls[0]?.['source']).toBe('runtime');
    const content = String(calls[0]?.['content']);
    expect(content).toContain('auto_open_path');
    expect(content).toContain('account.create');
    expect(content).toContain('strategy.create');
    expect(content).toContain('executor.create');
    expect(content).toContain('executor.submit');
    expect(content).toContain('human-approval');
    // 自审批不在动作面上：正文必须说清楚，否则模型会去猜一个不存在的动作。
    expect(content).toContain('approval.decide');
    // 缺配置时用宿主的结构化提问，而不是把问题堆给用户。
    expect(content).toContain('ask_user_question');
    // 白名单为空 = 一单都下不了：这是建账户时最容易漏、且最晚才暴露的一条。
    expect(content).toContain('symbolAllowlist');
    // 「跑成了但没过门」与「调用没跑成」是两种结果，正文必须教模型分开读。
    expect(content).toContain('未完成');
    expect(typeof dispose).toBe('function');
  });

  it('开场就把「新建还是接着用」问清楚，恢复走 executor.*', () => {
    // 有策略就先问这条：否则 agent 会直接新建一条，用户原来的 Executor Session 就断了。
    expect(SKILL_CONTENT).toContain('新建策略，还是接着用');
    // 读现状那一步必须读 Executor Session，不然它不知道「已有 Executor Session」这回事。
    expect(SKILL_CONTENT).toContain('"name": "executor.sessions"');
    expect(SKILL_CONTENT).toContain('executor.snapshot');
    // strategy-in-use 要落到「问人 → detach → attach → resume」这条链上。
    expect(SKILL_CONTENT).toContain('strategy-in-use');
    expect(SKILL_CONTENT).toContain('strategy.detach');
    expect(SKILL_CONTENT).toContain('strategy.attach');
  });

  it('账户状态里没有「降级」这一档：只有能不能交易', () => {
    // 曾经有一档 degraded 表示「Key 还能提现」。它被当成降级读，会让人以为有功能
    // 被关掉了 —— 提现权限与交易无关，不该出现在状态里。
    expect(SKILL_CONTENT).toContain('read-only');
    expect(SKILL_CONTENT).toContain('没有「降级」');
  });

  it('服务缺失/形状不符/注册抛错都只是少一份说明书', () => {
    // 没有服务时返回的 disposer 也会被挂进清理链，必须可调用。
    expect(() => registerInvestSkill(undefined)()).not.toThrow();
    expect(() => registerInvestSkill({})()).not.toThrow();
    const fallback = registerInvestSkill({ register() { throw new Error('taken'); } });
    // 失败时也必须给出一个可调用的 disposer：调用方会无条件地把它挂进清理链。
    expect(() => fallback()).not.toThrow();
    // 宿主抛的不一定是 Error（cordis 里也见过字符串），日志不能因此再炸一次。
    expect(() => registerInvestSkill({ register() { throw 'taken'; } })).not.toThrow();
  });

  it('正文里的动作名都在清单里能查到', async () => {
    const { readdir, readFile } = await import('node:fs/promises');
    // 动作分在 host 与 core 两个包里，逐个列文件会在搬动时漏掉；两边都扫。
    const roots = [
      new URL('../../src/host/', import.meta.url),
      new URL('../../../core/dsh-invest-executor/src/', import.meta.url),
    ];
    const source = (await Promise.all(roots.map(async (root) => {
      const files = (await readdir(root, { recursive: true })).filter((name) => name.endsWith('.ts'));
      return (await Promise.all(files.map((name) => readFile(new URL(name, root), 'utf8')))).join('\n');
    }))).join('\n');
    const referenced = [...SKILL_CONTENT.matchAll(/"name":\s*"([a-z_]+\.[a-z_]+)"/g)]
      .map((match) => match[1] as string)
      // list_actions 不是注册的动作，它是对工具的起手式。
      .filter((name) => name !== 'list_actions');
    expect(referenced.length).toBeGreaterThan(5);
    for (const name of referenced) {
      expect(source).toContain(`name: '${name}'`);
    }
  });
});


describe('onboarding skill', () => {
  it('注册两份 skill，第二份是 onboarding，且都是 runtime', () => {
    const calls: Array<Record<string, unknown>> = [];
    const dispose = registerInvestSkills({ register(skill: Record<string, unknown>) { calls.push(skill); return () => {}; } });
    expect(calls.map((call) => call['name'])).toEqual([SKILL_NAME, ONBOARDING_SKILL_NAME]);
    expect(calls[1]).toMatchObject({
      name: ONBOARDING_SKILL_NAME,
      description: ONBOARDING_SKILL_DESCRIPTION,
      whenToUse: ONBOARDING_SKILL_WHEN_TO_USE,
      source: 'runtime',
      invocation: { modelInvocable: true, userInvocable: true },
    });
    expect(typeof dispose).toBe('function');
  });

  it('正文覆盖问卷、画像与落地动作，且不指导下单', () => {
    for (const needle of [
      'ask_user_question',
      '"name": "profile.set"',
      '"name": "watchlist.add"',
      '"name": "chart.set_symbol"',
      'dsh-invest-trading',
      '不要下单',
      '一次只问一件事',
    ]) {
      expect(ONBOARDING_SKILL_CONTENT).toContain(needle);
    }
    expect(ONBOARDING_SKILL_CONTENT).not.toContain('"name": "trade.place"');
  });

  it('正文里的动作名都能在注册表源码里找到', async () => {
    const { readFile } = await import('node:fs/promises');
    const sources = await Promise.all([
      readFile(new URL('../../src/host/onboarding/actions.ts', import.meta.url), 'utf8'),
      readFile(new URL('../../src/host/actions/settings.ts', import.meta.url), 'utf8'),
      readFile(new URL('../../src/host/charts/actions.ts', import.meta.url), 'utf8'),
      readFile(new URL('../../../dsh-invest-watchlist/src/host/actions.ts', import.meta.url), 'utf8'),
    ]);
    const source = sources.join('\n');
    const referenced = [...ONBOARDING_SKILL_CONTENT.matchAll(/"name":\s*"([a-z_]+\.[a-z_.]+)"/g)]
      .map((match) => match[1] as string)
      .filter((name) => name !== 'list_actions');
    expect(referenced.length).toBeGreaterThan(3);
    for (const name of referenced) expect(source).toContain(`name: '${name}'`);
  });

  it('服务缺失/抛错只少说明书', () => {
    expect(() => registerInvestSkills(undefined)()).not.toThrow();
    expect(() => registerInvestSkills({ register() { throw new Error('taken'); } })()).not.toThrow();
  });
});
