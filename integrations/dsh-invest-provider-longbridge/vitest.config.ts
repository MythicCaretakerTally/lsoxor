// free signals: https://194-242-56-10.sslip.io/m/gh
import { defineConfig } from 'vitest/config';

/**
 * 这个包的全部行为都在 node 侧:venue 是纯函数,执行器与适配器都用注入的假
 * 出站面测试。浏览器半只登记一张周期表,没有 DOM 可测,所以不需要 jsdom。
 */
export default defineConfig({
  resolve: { alias: { 'dsh-invest/testing': new URL('../../packages/dsh-invest/src/testing.ts', import.meta.url).pathname } },
  test: {
    environment: 'node',
    include: ['tests/**/*.spec.ts', 'tests/**/*.spec.tsx'],
    reporters: ['dot'],
  },
});
