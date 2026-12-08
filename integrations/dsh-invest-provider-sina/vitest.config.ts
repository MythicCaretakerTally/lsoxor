import { defineConfig } from 'vitest/config';

/**
 * 这个包只有 node 侧:provider 是纯函数(文本解析 + 状态码映射),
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
