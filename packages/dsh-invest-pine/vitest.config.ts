// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { defineConfig } from 'vitest/config';

/**
 * 这个包只有 node 侧:evaluator 是纯计算(主机批处理),浏览器侧唯一的宿主差异
 * 是 Vela 的 Worker,而它被注入的工厂挡在用例之外(见 tests/engine.spec.ts)。
 *
 * 用例一律 import `src/**`,不 import `lib/**`:测试不需要先构建。产物层由
 * `scripts/build.mjs` 的自检负责。
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.spec.ts'],
    reporters: ['dot'],
  },
});
