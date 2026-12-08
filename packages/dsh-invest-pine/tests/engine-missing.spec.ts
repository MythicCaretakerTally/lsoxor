// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * pinets 是 peer:profile 里没装它时,host 半必须**还能加载** —— 失败要推迟到
 * 第一次运行脚本,并给出动作层认识的 `engine-missing`,而不是模块解析栈。
 *
 * 这里把 `pinets` 的模块工厂换成抛错,模拟「装了这个包、没装 peer」。
 */
import { describe, expect, it, vi } from 'vitest';
import { runPine } from '../src/shared/run.ts';

vi.mock('pinets', () => {
  throw new Error('Cannot find package "pinets"');
});

const BARS = [{ time: 1, open: 1, high: 1, low: 1, close: 1 }];

describe('pinets peer 缺席', () => {
  it('默认 runner 抛 code=engine-missing,保留 cause 与安装提示', async () => {
    const error = await runPine('//@version=6\nindicator("t")\nplot(close)', BARS)
      .then(
        () => { throw new Error('缺少 pinets 时不应成功'); },
        (reason: unknown) => reason,
      );

    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ code: 'engine-missing' });
    expect(String((error as Error).message)).toContain('pnpm add pinets');
    expect((error as Error & { cause?: unknown }).cause).toBeInstanceOf(Error);
  });
});
