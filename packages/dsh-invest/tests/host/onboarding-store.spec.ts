// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createOnboardingStore } from '../../src/host/onboarding/store.ts';
import { normalizeOnboardingState, normalizeProfile } from '../../src/shared/onboarding.ts';

const dir = (): Promise<string> => mkdtemp(join(tmpdir(), 'invest-onboarding-'));

describe('全局引导状态', () => {
  it('缺文件时是 new，写 started 后读回', async () => {
    const root = await dir();
    const store = createOnboardingStore({ dir: root, now: () => new Date('2026-11-18T00:00:00.000Z') });
    expect(await store.readOnboarding()).toEqual({ version: 1, status: 'new' });
    const written = await store.writeOnboarding({ status: 'started', answers: { markets: ['cn', 'crypto'], goal: 'watch' } });
    expect(written).toEqual({
      version: 1,
      status: 'started',
      at: '2026-11-18T00:00:00.000Z',
      answers: { markets: ['cn', 'crypto'], goal: 'watch' },
    });
    expect(await store.readOnboarding()).toEqual(written);
  });

  it('坏文件当 new，不抛错', async () => {
    const root = await dir();
    await writeFile(join(root, 'onboarding.json'), '{broken');
    expect(await createOnboardingStore({ dir: root }).readOnboarding()).toEqual({ version: 1, status: 'new' });
  });

  it('未知状态与未知市场被丢掉', () => {
    expect(normalizeOnboardingState({ version: 1, status: 'weird' })).toEqual({ version: 1, status: 'new' });
    expect(normalizeOnboardingState({ version: 1, status: 'started', answers: { markets: ['cn', 'nope'], goal: 'watch' } }))
      .toMatchObject({ answers: { markets: ['cn'], goal: 'watch' } });
    expect(normalizeOnboardingState({ version: 1, status: 'started', answers: { markets: [], goal: 'watch' } }).answers)
      .toBeUndefined();
  });

  it('模板卡逐次累加、去重；后续 started 不会冲掉已跑过的卡', async () => {
    const root = await dir();
    const store = createOnboardingStore({ dir: root, now: () => new Date('2026-11-18T00:00:00.000Z') });
    await store.writeOnboarding({ status: 'started', answers: { markets: ['crypto'], goal: 'paper-trade' }, templates: ['paper'] });
    const second = await store.writeOnboarding({ status: 'started', answers: { markets: ['crypto'], goal: 'research' }, templates: ['chart', 'paper'] });
    expect(second.templates).toEqual(['paper', 'chart']);
    expect((await store.readOnboarding()).templates).toEqual(['paper', 'chart']);
    /* 没有任何 templates 的写入也保留历史。 */
    const third = await store.writeOnboarding({ status: 'dismissed' });
    expect(third.templates).toEqual(['paper', 'chart']);
  });

  it('认不出的模板卡在读入时丢掉', () => {
    expect(normalizeOnboardingState({ version: 1, status: 'started', templates: ['paper', 'nope'] }).templates)
      .toEqual(['paper']);
    expect(normalizeOnboardingState({ version: 1, status: 'started', templates: [] }).templates).toBeUndefined();
  });

  it('写入只接受 started / dismissed', async () => {
    const root = await dir();
    const store = createOnboardingStore({ dir: root });
    await expect(store.writeOnboarding({ status: 'new' as never })).rejects.toThrow();
  });
});

describe('投资画像', () => {
  it('写入后读回；未知枚举与非法资金被丢掉', async () => {
    const root = await dir();
    const store = createOnboardingStore({ dir: root, now: () => new Date('2026-11-18T01:00:00.000Z') });
    await store.writeProfile({
      version: 1,
      updatedAt: '2026-11-18T01:00:00.000Z',
      markets: ['cn'],
      experience: 'some',
      horizon: 'swing',
      risk: 'balanced',
      goal: 'research',
      style: ['technical', 'news'],
      paperCapital: { currency: 'USDT', amount: 10000 },
    });
    expect(await store.readProfile()).toMatchObject({ markets: ['cn'], style: ['technical', 'news'] });
    expect((await readFile(join(root, 'profile.json'), 'utf8')).endsWith('\n')).toBe(true);
  });

  it('profile 文件坏掉读回 undefined，而不是抛错', async () => {
    const root = await dir();
    await writeFile(join(root, 'profile.json'), 'null');
    expect(await createOnboardingStore({ dir: root }).readProfile()).toBeUndefined();
  });

  it('归一化：缺 updatedAt / markets 为空 / 未知枚举', () => {
    expect(normalizeProfile({ version: 1, markets: ['cn'] })).toBeUndefined();
    expect(normalizeProfile({ version: 1, updatedAt: 'x', markets: [] })).toBeUndefined();
    expect(normalizeProfile({ version: 1, updatedAt: 'x', markets: ['cn'], risk: 'yolo' })).toEqual({
      version: 1,
      updatedAt: 'x',
      markets: ['cn'],
    });
    expect(normalizeProfile({ version: 1, updatedAt: 'x', markets: ['cn'], paperCapital: { currency: 'USDT', amount: 0 } }))
      .toEqual({ version: 1, updatedAt: 'x', markets: ['cn'] });
  });
});
