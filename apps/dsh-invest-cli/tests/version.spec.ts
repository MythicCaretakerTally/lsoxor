// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';

import { main, type IO } from '../src/main.ts';

/** 全部注入:用例不需要真进程、真终端、真宿主。 */
function fakeIO(overrides: Partial<IO> = {}): IO {
  return {
    stdout: () => {},
    stderr: () => {},
    env: {},
    cwd: process.cwd(),
    spawnHost: async () => {
      throw new Error('静态帮助不该起宿主');
    },
    ...overrides,
  };
}

it('version 打印包版本，不连宿主、不 spawn', async () => {
  const out: string[] = [];
  const code = await main(['version'], fakeIO({ stdout: (s) => out.push(s) }));
  expect(code).toBe(0);
  expect(out.join('')).toMatch(/^dsh-invest \d+\.\d+\.\d+/);
});

it('--help / -h 打印静态用法，退出码 0，不写 stderr', async () => {
  for (const flag of ['--help', '-h']) {
    const out: string[] = [];
    const err: string[] = [];
    const code = await main([flag], fakeIO({ stdout: (s) => out.push(s), stderr: (s) => err.push(s) }));
    expect(code).toBe(0);
    expect(out.join('')).toContain('version');
    // `help` 与 `doctor` 也在这份用法里 —— 静态帮助是它们的入口。
    expect(out.join('')).toContain('doctor');
    // spec §4.2：`--keep` 的宿主是短命采样器，帮助里必须说清。
    expect(out.join('')).toContain('短命采样器');
    expect(err).toEqual([]);
  }
});

it('version 拒绝多余的位置参数（exit 2），不静默忽略', async () => {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(['version', 'extra'], fakeIO({ stdout: (s) => out.push(s), stderr: (s) => err.push(s) }));
  expect(code).toBe(2);
  expect(out).toEqual([]);
  expect(err.join('')).toContain('extra');
});
