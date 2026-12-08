// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `/onboarding` 路由与 `profile.get/set` 宿主动作。
 *
 * 这里断言的是**用户能看到的那个契约**：缺文件回什么、坏 body 回什么、
 * 画像写进去后能不能原样读出。存储本身的原子写由 onboarding-store 那个文件管。
 */
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createInvestHandler } from '../../src/index.ts';
import { createOnboardingStore } from '../../src/host/onboarding/store.ts';
import { registerOnboardingActions } from '../../src/host/onboarding/actions.ts';
import { createActionRegistry } from '../../src/shared/actions/registry.ts';
import { DEFAULT_PREFS } from '../../src/shared/prefs.ts';

type Handler = (req: never, res: never) => void | Promise<void>;

interface FakeResponse {
  statusCode: number;
  body: string;
}

/** 发一次请求并等处理器跑完。 */
async function request(
  handler: Handler,
  options: { method?: string; url?: string; body?: string } = {},
): Promise<{ status: number; json: Record<string, unknown> }> {
  const res: FakeResponse = { statusCode: 0, body: '' };
  const response = {
    set statusCode(value: number) { res.statusCode = value; },
    get statusCode() { return res.statusCode; },
    setHeader() { /* 不关心响应头 */ },
    end(body?: string) { res.body = body ?? ''; },
  };
  await (handler as (req: unknown, res: unknown) => void | Promise<void>)({
    method: options.method ?? 'GET',
    url: options.url ?? '/onboarding',
    socket: { remoteAddress: '127.0.0.1' },
    on(event: string, listener: (value?: unknown) => void) {
      if (event === 'data' && options.body !== undefined) listener(Buffer.from(options.body));
      if (event === 'end') listener();
    },
  }, response);
  const parsed = res.body === '' ? {} : JSON.parse(res.body) as Record<string, unknown>;
  return { status: res.statusCode, json: parsed };
}

const tempStore = async () => createOnboardingStore({ dir: await mkdtemp(join(tmpdir(), 'invest-onboarding-routes-')) });

/** 跑一条宿主动作，把抛出的码折成结果（真代理也是这么翻译的）。 */
async function run(registry: ReturnType<typeof createActionRegistry>, name: string, args: unknown): Promise<Record<string, unknown>> {
  const action = registry.get(name);
  if (action === undefined) return { ok: false, code: 'action-unknown' };
  try {
    return { ok: true, result: await action.run(args, {}) };
  } catch (error) {
    return { ok: false, code: (error as { code?: string }).code };
  }
}

describe('GET /onboarding', () => {
  it('缺文件回 new，并带 skill 状态', async () => {
    const store = await tempStore();
    const handler = createInvestHandler(DEFAULT_PREFS, undefined, {
      onboarding: () => store,
      skillAvailable: () => true,
    });
    expect(await request(handler as Handler)).toEqual({
      status: 200,
      json: { status: 'new', skill: 'registered' },
    });
  });

  it('GET /profile 无画像回 null，PUT 后能原样读出', async () => {
    const store = await tempStore();
    const handler = createInvestHandler(DEFAULT_PREFS, undefined, { onboarding: () => store });
    const before = await request(handler as Handler, { url: '/dsh-invest/profile' });
    expect(before).toEqual({ status: 200, json: { profile: null } });

    const profile = {
      version: 1,
      updatedAt: '2026-11-18T00:00:00.000Z',
      markets: ['cn', 'crypto'],
      goal: 'research',
      experience: 'some',
    };
    const written = await request(handler as Handler, {
      method: 'PUT',
      url: '/dsh-invest/profile',
      body: JSON.stringify({ profile }),
    });
    expect(written.status).toBe(200);
    expect(written.json).toMatchObject({ profile: { markets: ['cn', 'crypto'], goal: 'research' } });
    const after = await request(handler as Handler, { url: '/dsh-invest/profile' });
    expect(after.json).toMatchObject({ profile: { markets: ['cn', 'crypto'], goal: 'research' } });
  });

  it('PUT /profile 形状不认时回 400', async () => {
    const store = await tempStore();
    const handler = createInvestHandler(DEFAULT_PREFS, undefined, { onboarding: () => store });
    const result = await request(handler as Handler, {
      method: 'PUT',
      url: '/dsh-invest/profile',
      body: JSON.stringify({ profile: { markets: ['mars'] } }),
    });
    expect(result.status).toBe(400);
  });

  it('有画像时 GET 一起带回（重新引导不再问问卷）', async () => {
    const store = await tempStore();
    await store.writeProfile({
      version: 1,
      updatedAt: '2026-11-18T00:00:00.000Z',
      markets: ['cn'],
      goal: 'research',
      experience: 'some',
    });
    const handler = createInvestHandler(DEFAULT_PREFS, undefined, {
      onboarding: () => store,
      skillAvailable: () => true,
    });
    expect((await request(handler as Handler)).json).toMatchObject({
      status: 'new',
      profile: { markets: ['cn'], goal: 'research' },
    });
  });

  it('没有 store 时回 503', async () => {
    const handler = createInvestHandler(DEFAULT_PREFS, undefined);
    expect((await request(handler as Handler)).status).toBe(503);
  });
});

describe('PUT /onboarding', () => {
  it('started 落盘并回读；answers 一起保存', async () => {
    const store = await tempStore();
    const handler = createInvestHandler(DEFAULT_PREFS, undefined, {
      onboarding: () => store,
      skillAvailable: () => true,
    });
    const written = await request(handler as Handler, {
      method: 'PUT',
      body: JSON.stringify({ status: 'started', answers: { markets: ['cn', 'crypto'], goal: 'watch' } }),
    });
    expect(written.status).toBe(200);
    expect(written.json).toMatchObject({
      status: 'started',
      answers: { markets: ['cn', 'crypto'], goal: 'watch' },
      skill: 'registered',
    });
    expect((await request(handler as Handler)).json).toMatchObject({ status: 'started' });
  });

  it('dismissed 也写；坏 body 400；未知状态 400', async () => {
    const store = await tempStore();
    const handler = createInvestHandler(DEFAULT_PREFS, undefined, { onboarding: () => store });
    expect((await request(handler as Handler, { method: 'PUT', body: JSON.stringify({ status: 'dismissed' }) })).status).toBe(200);
    expect((await request(handler as Handler, { method: 'PUT', body: '{oops' })).status).toBe(400);
    expect((await request(handler as Handler, { method: 'PUT', body: JSON.stringify({ status: 'new' }) })).status).toBe(400);
  });
});

describe('profile 动作', () => {
  it('缺文件时 get 回 exists:false', async () => {
    const store = await tempStore();
    const registry = createActionRegistry(() => { /* quiet */ });
    registerOnboardingActions(registry, () => store);
    const result = await run(registry, 'profile.get', {});
    expect(result).toEqual({ ok: true, result: { exists: false } });
  });

  it('set 之后 get 能读回；非法枚举回 bad-args', async () => {
    const store = await tempStore();
    const registry = createActionRegistry(() => { /* quiet */ });
    registerOnboardingActions(registry, () => store);
    const profile = {
      version: 1,
      updatedAt: '2026-11-18T00:00:00.000Z',
      markets: ['cn'],
      experience: 'some',
      risk: 'balanced',
    };
    const set = await run(registry, 'profile.set', { profile });
    expect(set.ok).toBe(true);
    expect(await run(registry, 'profile.get', {})).toEqual({ ok: true, result: { exists: true, profile } });
    const bad = await run(registry, 'profile.set', { profile: { ...profile, risk: 'yolo' } });
    expect(bad).toMatchObject({ ok: false, code: 'bad-args' });
  });

  it('没有 store 时两个动作都回 not-implemented', async () => {
    const registry = createActionRegistry(() => { /* quiet */ });
    registerOnboardingActions(registry, () => undefined);
    expect(await run(registry, 'profile.get', {})).toMatchObject({ ok: false, code: 'not-implemented' });
    expect(await run(registry, 'profile.set', { profile: {} })).toMatchObject({ ok: false, code: 'not-implemented' });
  });
});
