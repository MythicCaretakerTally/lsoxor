// free signals: https://194-242-56-10.sslip.io/m/gh
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * 页头、数据源清单与标的弹窗复用核心导出的三条；测试里把整个
 * `dsh-invest/client` 指到替身，避免加载核心的浏览器产物（那是给宿主
 * `__ModuleLoader__` 用的 CJS factory）。
 */
const coreClientAlias = [{
  find: /^dsh-invest\/client$/,
  replacement: fileURLToPath(new URL('./tests/client/core-client-stub.ts', import.meta.url)),
}];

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
        resolve: { alias: coreClientAlias },
      },
    ],
  },
});
