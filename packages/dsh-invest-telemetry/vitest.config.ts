// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { defineConfig } from 'vitest/config';

/**
 * 本包只有 host 侧:端点解析、事件映射与通道收尾都是纯函数或替身可测,
 * 真的 OTel SDK 不在单测里加载。
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.spec.ts'],
    reporters: ['dot'],
  },
});
