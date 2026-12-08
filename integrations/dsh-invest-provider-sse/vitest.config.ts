import { defineConfig } from 'vitest/config';

/**
 * 这个包只有 node 侧:venue 是纯函数式配置(URL、解析、聚合)加两个 SDK 面,
 * 注册面是装配期代码。没有浏览器半,所以不需要 jsdom。
 */
export default defineConfig({
  resolve: { alias: { 'dsh-invest/testing': new URL('../../packages/dsh-invest/src/testing.ts', import.meta.url).pathname } },
  test: {
    environment: 'node',
    include: ['tests/**/*.spec.ts'],
    reporters: ['dot'],
  },
});
