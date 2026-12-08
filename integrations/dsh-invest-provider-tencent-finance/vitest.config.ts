// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { defineConfig } from 'vitest/config';

/**
 * 两个项目：host 侧是纯 node（venue / dataset 的请求与解析），浏览器侧要 jsdom
 * 与 React（「成交趋势」「全球机会」两张卡与详情）。
 *
 * 用例一律 import `src/**`；产物层由 `scripts/verify.mjs` 负责。
 */
export default defineConfig({
  resolve: { alias: { 'dsh-invest/testing': new URL('../../packages/dsh-invest/src/testing.ts', import.meta.url).pathname } },
  test: {
    reporters: ['dot'],
    projects: [
      {
        test: {
          name: 'host',
          include: ['tests/**/*.spec.ts'],
          exclude: ['tests/client/**'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'client',
          include: ['tests/client/**/*.spec.{ts,tsx}'],
          environment: 'jsdom',
          setupFiles: ['tests/client/setup.ts'],
        },
      },
    ],
  },
});
