// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * host 侧是纯 node(账户代理、凭据、LLM adapter),浏览器侧要 jsdom 与 React。
 *
 * 用例一律 import `src/**`;产物层由 `scripts/verify.mjs` 与 `scripts/verify-pack.mjs` 负责。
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
        // 宿主原语真身带 CSS module 与未声明的运行期依赖;jsdom 里只顶替模块名。
        resolve: {
          alias: [{
            find: /^@deepseek-ai\/dsh-client-ui-primitives$/,
            replacement: fileURLToPath(new URL('./tests/client/primitives-stub.tsx', import.meta.url)),
          }],
        },
      },
    ],
  },
});
