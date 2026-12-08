// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      'dsh-invest/identity': fileURLToPath(new URL('../../dsh-invest/src/identity.ts', import.meta.url)),
      'dsh-invest-shared': fileURLToPath(new URL('../../dsh-invest-shared/src/index.ts', import.meta.url)),
    },
  },
  test: {
    include: ['tests/**/*.spec.ts'],
    environment: 'node',
  },
});
