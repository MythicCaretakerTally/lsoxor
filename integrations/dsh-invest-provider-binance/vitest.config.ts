// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { defineConfig } from 'vitest/config';

/**
 * 这个包只有 node 侧:venue 是纯函数(请求 URL + 解析),注册面是装配期代码。
 * 没有浏览器半,所以不需要 jsdom。
 */
export default defineConfig({
  resolve: { alias: { 'dsh-invest/testing': new URL('../../packages/dsh-invest/src/testing.ts', import.meta.url).pathname } },
  test: {
    environment: 'node',
    include: ['tests/**/*.spec.ts', 'tests/**/*.spec.tsx'],
    reporters: ['dot'],
  },
});
