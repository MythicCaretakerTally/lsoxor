import { defineConfig } from 'vitest/config';

/**
 * 两个项目:host 侧是纯 node,浏览器侧要 jsdom 与 React。
 *
 * 用例一律 import `src/**`;产物层由 `scripts/verify*.mjs` 负责。
 */
export default defineConfig({
  test: {
    reporters: ['dot'],
    projects: [
      {
        test: {
          name: 'host',
          include: ['tests/host/**/*.spec.ts', 'tests/package.spec.ts'],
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
