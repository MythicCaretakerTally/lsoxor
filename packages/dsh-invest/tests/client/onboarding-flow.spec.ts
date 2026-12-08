// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { prefillOnboardingSession, type OnboardingServices } from '../../src/client/onboarding-flow.ts';
import type { OnboardingApi } from '../../src/client/onboarding-api.ts';
import { DICT_ZH, interpolate, type Translate } from '../../src/client/i18n.ts';

const t: Translate = (key, params) => interpolate((DICT_ZH as Record<string, string>)[key] ?? key, params);

/** 记录调用顺序的服务替身。 */
function services(calls: string[], options: {
  throwOnStart?: boolean;
  workspace?: { workspaceId: string; path: string; title: string } | undefined;
} = {}): OnboardingServices {
  return {
    uiWorkspace: {
      startSession(workspaceId, startOptions) {
        calls.push(`start:${workspaceId}:${startOptions?.whenDraftExists ?? 'none'}`);
        if (options.throwOnStart === true) throw new Error('no surface');
      },
    },
    workspaces: {
      list: { getSnapshot: () => ({ items: options.workspace === undefined ? [] : [options.workspace] }) },
      async initializeDefault() {
        calls.push('initializeDefault');
        return { workspaceId: 'ws-default' };
      },
      async create() { calls.push('create'); return { workspaceId: 'ws-new' }; },
    },
  };
}

function api(calls: string[], update: () => Promise<void> = async () => { calls.push('update'); }): OnboardingApi {
  return {
    async read() { return { status: 'new', skill: 'registered' }; },
    update: update as OnboardingApi['update'],
    async writeProfile(profile) { calls.push('writeProfile'); return profile; },
  };
}

describe('预填会话', () => {
  it('顺序：initializeDefault → startSession(append) → 验证 → update', async () => {
    const calls: string[] = [];
    const result = await prefillOnboardingSession({
      services: services(calls),
      api: api(calls),
      prompt: 'P',
      t,
      verifyPrefill: async () => { calls.push('verify'); return true; },
    });
    expect(result).toEqual({ ok: true, prefill: 'verified' });
    expect(calls).toEqual(['initializeDefault', 'start:ws-default:append', 'verify', 'update']);
  });

  it('验证不到 prompt 时不写状态，返回 unverified（调用方保留弹窗兜底）', async () => {
    const calls: string[] = [];
    const result = await prefillOnboardingSession({
      services: services(calls),
      api: api(calls),
      prompt: 'P',
      t,
      verifyPrefill: async () => false,
    });
    expect(result).toEqual({ ok: true, prefill: 'unverified' });
    expect(calls).not.toContain('update');
  });

  it('workspacePath 命中已有工作区时直接用它的 id', async () => {
    const calls: string[] = [];
    await prefillOnboardingSession({
      services: services(calls, { workspace: { workspaceId: 'ws-path', path: '/w', title: 'w' } }),
      api: api(calls),
      prompt: 'P',
      workspacePath: '/w',
      t,
      verifyPrefill: async () => true,
    });
    expect(calls).toContain('start:ws-path:append');
    expect(calls).not.toContain('initializeDefault');
  });

  it('显式 workspaceId 优先', async () => {
    const calls: string[] = [];
    await prefillOnboardingSession({ services: services(calls), api: api(calls), prompt: 'P', workspaceId: 'ws-x', t });
    expect(calls).toContain('start:ws-x:append');
  });

  it('startSession 抛错：返回 ok:false，不写状态', async () => {
    const calls: string[] = [];
    const result = await prefillOnboardingSession({
      services: services(calls, { throwOnStart: true }),
      api: api(calls),
      prompt: 'P',
      t,
      verifyPrefill: async () => true,
    });
    expect(result.ok).toBe(false);
    expect(calls).not.toContain('update');
  });

  it('api.update 失败时仍算成功（会话已经打开，不能再让人点一次）', async () => {
    const calls: string[] = [];
    const result = await prefillOnboardingSession({
      services: services(calls),
      api: api(calls, async () => { throw new Error('disk'); }),
      prompt: 'P',
      t,
      verifyPrefill: async () => true,
    });
    expect(result.ok).toBe(true);
    expect(calls.some((call) => call.startsWith('start:'))).toBe(true);
  });
});


function modernServices(calls: string[], prepared: 'applied' | 'preserved' | 'blocked' = 'applied'): OnboardingServices {
  const base = services(calls);
  return {
    ...base,
    uiWorkspace: {
      ...base.uiWorkspace,
      async connectWorkspace(workspaceId) { calls.push(`connect:${workspaceId}`); return 's1'; },
      openSession(id) { calls.push(`open:${id}`); },
    },
    sessions: {
      retain(id, options) {
        calls.push(`retain:${id}:${options.source}`);
        return { ready: Promise.resolve(), binding: { id }, release() { calls.push('release'); } };
      },
    },
    conversation: {
      input: {
        requestDraftInitialization(_binding, options) {
          calls.push(`prepare:${options.whenDraftExists}`);
          return prepared;
        },
      },
    },
  };
}

describe('新版宿主：可观察的草稿初始化', () => {
  it('connect → retain → prepare(append) → open → release → update', async () => {
    const calls: string[] = [];
    const result = await prefillOnboardingSession({ services: modernServices(calls), api: api(calls), prompt: 'P', t });
    expect(result).toEqual({ ok: true, prefill: 'verified' });
    expect(calls).toEqual([
      'initializeDefault',
      'connect:ws-default',
      'retain:s1:dshInvestOnboarding',
      'prepare:append',
      'open:s1',
      'release',
      'update',
    ]);
  });

  it('blocked：不 open、不 update，返回 unverified', async () => {
    const calls: string[] = [];
    const result = await prefillOnboardingSession({
      services: modernServices(calls, 'blocked'),
      api: api(calls),
      prompt: 'P',
      t,
    });
    expect(result).toEqual({ ok: true, prefill: 'unverified' });
    expect(calls).toContain('release');
    expect(calls.some((call) => call.startsWith('open:'))).toBe(false);
    expect(calls).not.toContain('update');
  });
});
