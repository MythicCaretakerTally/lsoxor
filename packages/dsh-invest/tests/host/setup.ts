// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * host 项目的全局 setup。
 *
 * 出站闸门是**进程级**的(配额属于本机出口 IP,不属于某个运行时),所以它会在
 * 用例之间留下冷却与计数。每个用例前换一份新的:测试要证明的是单次行为,不是
 * 「上一个用例把哪台主机打红过」。
 *
 * @module tests/host/setup
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach } from 'vitest';
import { resetHostGate } from '../../src/host/feed/host-gate.ts';

/*
 * 全局设置/账户现在落在 `$DSH_HOME/invest`；测试必须有一份临时 home，
 * 否则会写进开发者真实的 `~/.dsh`。
 */
const testHome = mkdtempSync(join(tmpdir(), 'dsh-invest-test-home-'));
process.env.DSH_HOME = testHome;

beforeEach(() => {
  resetHostGate();
  // 全局设置/账户是每个用例的新起点；否则前一条用例写进去的字段会漏给下一条。
  rmSync(join(testHome, 'invest', 'settings.json'), { force: true });
  rmSync(join(testHome, 'invest', 'accounts.json'), { force: true });
});

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true });
});
