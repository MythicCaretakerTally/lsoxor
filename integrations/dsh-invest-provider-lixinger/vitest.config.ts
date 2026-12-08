// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { defineConfig } from 'vitest/config';

/**
 * 这个包只有 node 侧:一份 dataset(参数校验 + 上游请求 + 解析)与一张配置后端。
 * 没有浏览器半,所以不需要 jsdom。
 *
 * `dsh-invest/testing` 的 alias 是必需的:tsconfig paths 只影响 typecheck,
 * 测试里那是一条真实模块加载 —— 没有 alias 时会去读未构建的 `lib/testing.js`。
 */
export default defineConfig({
  resolve: { alias: { 'dsh-invest/testing': new URL('../../packages/dsh-invest/src/testing.ts', import.meta.url).pathname } },
  test: {
    environment: 'node',
    include: ['tests/**/*.spec.ts'],
    reporters: ['dot'],
  },
});
