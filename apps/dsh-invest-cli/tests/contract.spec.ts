// free signals: https://194-242-56-10.sslip.io/m/gh
import type { InvestActionInfo } from 'dsh-invest';
import { expect, it } from 'vitest';

import { CLI_API_MAJOR } from '../src/client.ts';
import { commandOf } from '../src/manifest.ts';

/**
 * 契约测试：CLI 与宿主是两个发版节奏的包，字段悄悄改名必须在这里先红，
 * 而不是在用户机器上第一次出现。
 *
 * 值 import 核心是**只在本测试里**允许的：运行期（`bin/`）对核心只有类型依赖，
 * 由 `scripts/build.mjs` 的产物自检钉住。所以这里走相对源码路径，而不是包名。
 */

it('CLI 的契约主版本与核心的 INVEST_API_VERSION 一致', async () => {
  const { INVEST_API_VERSION } = (await import(
    '../../../packages/dsh-invest/src/shared/actions.ts'
  )) as typeof import('../../../packages/dsh-invest/src/shared/actions.ts');

  expect(CLI_API_MAJOR).toBe(INVEST_API_VERSION);
});

it('核心真实形状的一条动作能被 CLI 原样投影（多点号）', () => {
  // 字段名逐个来自核心的 InvestActionInfo；类型由 `satisfies` 钉住，不是复制一份。
  // 这条测的是运行期投影不吃形状差异（多点号不被二次切分）。
  const sample = {
    name: 'session.unknown.resolve',
    side: 'host',
    title: 't',
    args: { type: 'object' },
    idempotency: 'mutable',
  } satisfies InvestActionInfo;

  expect(commandOf(sample)).toEqual({ group: 'session', verb: 'unknown.resolve' });
});
