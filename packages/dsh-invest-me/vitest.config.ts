// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * 页面头复用核心导出的 `PageHeader`;测试里把它指到核心源码,避免加载核心的
 * 浏览器产物(那是给宿主 `__ModuleLoader__` 用的 CJS factory)。
 */
const coreClientAlias = [{
  find: /^dsh-invest\/client$/,
  replacement: fileURLToPath(new URL('../dsh-invest/src/client/index.ts', import.meta.url)),
}];

/** 宿主原语在 jsdom 里换替身:真身静态 import 了 CSS 与宿主打包的依赖。 */
const primitiveStubAlias = [{
  find: /^@deepseek-ai\/dsh-client-ui-primitives$/,
  replacement: fileURLToPath(new URL('./tests/client/helpers/primitives-stub.tsx', import.meta.url)),
}];

/** 两个项目:host 侧只放包清单判据(纯 node),浏览器侧要 jsdom 与 React。 */
export default defineConfig({
  test: {
    reporters: ['dot'],
    projects: [
      {
        test: {
          name: 'host',
          include: ['tests/package.spec.ts'],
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
        resolve: { alias: [...coreClientAlias, ...primitiveStubAlias] },
      },
    ],
  },
});
