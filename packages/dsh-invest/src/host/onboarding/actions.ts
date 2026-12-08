/**
 * 投资画像的宿主动作：`profile.get` / `profile.set`。
 *
 * 为什么是动作而不是让 agent 往文件里写 JSON：动作面是 agent 唯一被教过的
 * 写入通道（`list_actions` 列 schema、宿主预校验、失败有码）。让模型自己拼
 * 文件路径，等于把「画像存在哪、什么形状合法」变成一次不可复核的自由发挥。
 *
 * 没有 store 时两条都回 `not-implemented`：这是部署没接上，不是参数错。
 *
 * @module dsh-invest/host/onboarding/actions
 */

import { codedError } from '../../shared/actions.ts';
import type { ActionRegistry } from '../../shared/actions/registry.ts';
import {
  normalizeProfile,
  ONBOARDING_GOALS,
  ONBOARDING_MARKETS,
  PROFILE_EXPERIENCES,
  PROFILE_HORIZONS,
  PROFILE_RISKS,
  PROFILE_STYLES,
} from '../../shared/onboarding.ts';
import type { InvestLogger } from '../../shared/log.ts';
import type { OnboardingStore } from './store.ts';

/**
 * 注册画像动作。
 * @param registry - 宿主动作注册表。
 * @param store - 全局状态存储（惰性解析；缺席时动作回 not-implemented）。
 * @param log - 诊断出口（读失败时说一句，不让用户只看到空结果）。
 * @returns 幂等 disposer。
 */
export function registerOnboardingActions(
  registry: ActionRegistry,
  store: () => OnboardingStore | undefined,
  log?: InvestLogger,
): () => void {
  const disposeHint = registry.describe(
    'profile',
    '投资画像:profile.get / profile.set;首次引导问卷的产物。',
  );
  const disposeGet = registry.register({
    name: 'profile.get',
    side: 'host',
    class: 'headless',
    title: '读取用户初步投资画像（首次引导问卷的产物）',
    args: { type: 'object' },
    idempotency: 'pure',
    timeoutMs: 5_000,
    async run() {
      const target = store();
      if (target === undefined) throw codedError('not-implemented', '这个部署没有接上画像存储。');
      try {
        const profile = await target.readProfile();
        return profile === undefined ? { exists: false } : { exists: true, profile };
      } catch (error) {
        log?.warn(`读取画像失败：${error instanceof Error ? error.message : String(error)}`);
        throw codedError('script-error', `读取画像失败：${error instanceof Error ? error.message : String(error)}`);
      }
    },
  });

  const disposeSet = registry.register({
    name: 'profile.set',
    side: 'host',
    class: 'headless',
    title: '写入用户初步投资画像（整份替换；未回答的字段缺席，不填默认值）',
    args: {
      type: 'object',
      required: ['profile'],
      properties: {
        profile: { type: 'object', description: '见 dsh-invest-onboarding 技能里的画像形状' },
      },
    },
    idempotency: 'mutable',
    timeoutMs: 5_000,
    async run(args) {
      const target = store();
      if (target === undefined) throw codedError('not-implemented', '这个部署没有接上画像存储。');
      const input = typeof args === 'object' && args !== null ? args as Record<string, unknown> : {};
      const raw = typeof input['profile'] === 'object' && input['profile'] !== null
        ? input['profile'] as Record<string, unknown>
        : undefined;
      if (raw !== undefined) {
        /*
         * 读文件时归一化**丢弃**认不出的值（手改/旧版本不该让画像打不开）；
         * 写入口反过来要**拒绝**：agent 写错一个枚举却被静默丢掉，用户会以为
         * 「这条偏好已保存」。校验放在写入口，容错留在读入口。
         */
        const enumProblem = (key: string, allowed: readonly string[]): string | undefined => {
          const value = raw[key];
          return value === undefined || (typeof value === 'string' && allowed.includes(value))
            ? undefined
            : `${key} 不认识：${String(value)}`;
        };
        const problems = [
          enumProblem('experience', PROFILE_EXPERIENCES),
          enumProblem('horizon', PROFILE_HORIZONS),
          enumProblem('risk', PROFILE_RISKS),
          enumProblem('goal', ONBOARDING_GOALS),
          ...(Array.isArray(raw['markets'])
            ? raw['markets'].map((one) => ONBOARDING_MARKETS.includes(one as never) ? undefined : `markets 里有不认识的 id：${String(one)}`)
            : []),
          ...(Array.isArray(raw['style'])
            ? raw['style'].map((one) => PROFILE_STYLES.includes(one as never) ? undefined : `style 里有不认识的 id：${String(one)}`)
            : []),
        ].filter((one): one is string => one !== undefined);
        if (problems.length > 0) throw codedError('bad-args', problems.join('；'));
      }
      const normalized = normalizeProfile(input['profile']);
      if (normalized === undefined) {
        throw codedError('bad-args', 'profile 不合法：至少需要 version:1、updatedAt 与非空 markets，枚举值必须认识');
      }
      try {
        return { profile: await target.writeProfile(normalized) };
      } catch (error) {
        log?.warn(`写入画像失败：${error instanceof Error ? error.message : String(error)}`);
        throw codedError('script-error', `写入画像失败：${error instanceof Error ? error.message : String(error)}`);
      }
    },
  });

  return () => {
    disposeHint();
    disposeSet();
    disposeGet();
  };
}
