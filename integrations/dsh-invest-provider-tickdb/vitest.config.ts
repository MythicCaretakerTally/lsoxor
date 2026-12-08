// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { 'dsh-invest/testing': new URL('../../packages/dsh-invest/src/testing.ts', import.meta.url).pathname } },
  test: {
    environment: 'node',
    include: ['tests/**/*.spec.ts'],
    reporters: ['dot'],
  },
});
