// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { createMemoryExecutorSessionPersistence } from '../src/memory.ts';
import { describeExecutorSessionPersistenceContract } from '../src/testing.ts';

describeExecutorSessionPersistenceContract({
  label: 'memory',
  async setup() {
    return {
      persistence: createMemoryExecutorSessionPersistence(),
      dispose: async () => {},
    };
  },
});
