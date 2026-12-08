import { defineConfig } from 'vitest/config';

/**
 * 这个包只有 node 侧:九个 venue 都是「请求 + 解析 + 限速队列」的纯函数面,
 * 注册面是装配期代码。没有浏览器半,所以不需要 jsdom。
 *
 * `dsh-invest/testing` 的 alias 是必需的:tsconfig paths 只影响 typecheck,
 * 测试里那是一条真实模块加载 —— 没有 alias 时会去读未构建的 `lib/testing.js`。
 */
export default defineConfig({
  resolve: { alias: { 'dsh-invest/testing': new URL('../../packages/dsh-invest/src/testing.ts', import.meta.url).pathname } },
  test: {
    environment: 'node',
    include: ['tests/**/*.spec.ts', 'tests/**/*.spec.tsx'],
    reporters: ['dot'],
  },
});
