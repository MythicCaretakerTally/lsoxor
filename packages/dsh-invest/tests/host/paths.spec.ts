/**
 * 全局路径规则:每个全局库文件都必须跟 `DSH_HOME` 走。
 *
 * 判据是「设了 `DSH_HOME` 之后没有任何一条全局路径还指向真实 home」——
 * `catalog.sqlite` 曾经直接 `homedir()` 拼,用户的 home 里会多出一份谁也删不掉的缓存。
 * @module tests/host/paths
 */

import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dshHome, globalCacheDir, globalInvestDir, investDir } from '../../src/host/paths.ts';

const HOME = '/tmp/dsh-home';

describe('host/paths', () => {
  it('给了 DSH_HOME 的全局路径都在它下面', () => {
    const env = { DSH_HOME: HOME };
    expect(dshHome(env)).toBe(HOME);
    expect(globalInvestDir(env)).toBe(join(HOME, 'invest'));
    expect(globalCacheDir(env)).toBe(join(HOME, 'invest', 'cache'));
  });

  it('没有 DSH_HOME 才回落到 ~/.dsh', () => {
    const env = {};
    expect(dshHome(env)).toBe(join(homedir(), '.dsh'));
    expect(globalInvestDir(env)).toBe(join(homedir(), '.dsh', 'invest'));
    expect(globalCacheDir(env)).toBe(join(homedir(), '.dsh', 'invest', 'cache'));
  });

  it('工作区数据根按工作区拼,与全局 home 无关', () => {
    expect(investDir('/repo')).toBe(join('/repo', '.dsh', 'invest'));
  });
});
