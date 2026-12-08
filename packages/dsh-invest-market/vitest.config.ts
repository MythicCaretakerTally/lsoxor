// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/** 头部搜索 value-import 核心的 symbol search 面板；测试里换成只含这一面的替身。 */
const coreClientAlias = [{
  find: /^dsh-invest\/client$/,
  replacement: fileURLToPath(new URL('./tests/client/helpers/core-client.ts', import.meta.url)),
}];

/** 宿主原语在 jsdom 里换成替身（真身的运行期依赖在 isolated linker 下解析不到）。 */
const primitivesAlias = [{
  find: /^@deepseek-ai\/dsh-client-ui-primitives$/,
  replacement: fileURLToPath(new URL('./tests/client/helpers/primitives-stub.tsx', import.meta.url)),
}];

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
        resolve: { alias: [...coreClientAlias, ...primitivesAlias] },
      },
    ],
  },
});
