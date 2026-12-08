// free signals: https://194-242-56-10.sslip.io/m/gh
import { defineConfig } from 'vitest/config';

/**
 * 单项目:CLI 是纯 node 进程,没有浏览器半。用例一律 import `src/**`;
 * 产物层由 `scripts/build.mjs` 的自检与 `check:all` 里的 `node --check` 负责。
 */
export default defineConfig({
  test: {
    reporters: ['dot'],
    environment: 'node',
    include: ['tests/**/*.spec.ts'],
  },
});
