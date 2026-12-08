// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 自举：建目录、写 schemas，幂等。
 *
 * 不预建任何 venue/symbol 目录（按需创建）；已存在的文件**一律不改**。
 *
 * @module dsh-invest/host/lake/init
 */

import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { stateDbFor } from './state.ts';
import { columnsFor, DATA_KINDS, LAKE_SCHEMA_VERSION } from './types.ts';

/**
 * 确保湖的最小结构存在。
 * @param root - 湖根。
 */
export async function ensureLake(root: string): Promise<void> {
  await mkdir(join(root, '_meta'), { recursive: true });
  await mkdir(join(root, '_cache'), { recursive: true });
  await mkdir(join(root, '_state'), { recursive: true });
  const state = stateDbFor(root);
  if (state.read('schemas') === undefined) {
    state.write('schemas', `${JSON.stringify({
      schemaVersion: LAKE_SCHEMA_VERSION,
      kinds: Object.fromEntries(DATA_KINDS.map((kind) => [kind, columnsFor(kind)])),
    }, null, 2)}\n`);
  }
}
