import { defineConfig } from 'vitest/config';

/**
 * 这个包只有 node 侧：dataset 的读取是纯函数（请求 URL + 解析），注册面是装配期代码。
 * 没有浏览器半，所以不需要 jsdom。
 *
 * `identity` 与 `testing` 是两个允许**值导入**的入口，alias 照 provider 的惯例留着：
 * 本包没用到它们，但 tsconfig paths 只影响 typecheck，测试里真要值导入时必须有 alias
 * —— 没有时走核心 `exports` 指向的未构建 `lib/*.js`（干净 checkout 上不存在）。
 */
export default defineConfig({
  resolve: {
    alias: {
      'dsh-invest/identity': new URL('../../packages/dsh-invest/src/identity.ts', import.meta.url).pathname,
      'dsh-invest/testing': new URL('../../packages/dsh-invest/src/testing.ts', import.meta.url).pathname,
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.spec.ts'],
    reporters: ['dot'],
  },
});
