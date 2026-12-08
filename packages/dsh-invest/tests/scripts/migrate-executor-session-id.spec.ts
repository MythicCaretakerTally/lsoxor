import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { migrateExecutorId, migrateValue } from '../../scripts/migrate-executor-session-id.mjs';

const PACKAGE = fileURLToPath(new URL('../..', import.meta.url));
const SCRIPT = join(PACKAGE, 'scripts', 'migrate-executor-session-id.mjs');

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-executor-id-'));
  roots.push(root);
  return root;
}

/** 只建迁移脚本会读的三张表；列名就是它的契约。 */
function seed(file: string, sessions: readonly {
  readonly id: string;
  readonly state: string;
  readonly header: unknown;
  readonly event?: unknown;
  readonly snapshot?: unknown;
}[]): void {
  const db = new DatabaseSync(file);
  try {
    db.exec(`
      CREATE TABLE session (session_id TEXT PRIMARY KEY, header TEXT NOT NULL, state TEXT NOT NULL);
      CREATE TABLE event (session_id TEXT NOT NULL, seq INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (session_id, seq));
      CREATE TABLE checkpoint (session_id TEXT NOT NULL, as_of_seq INTEGER NOT NULL, snapshot TEXT NOT NULL, chat_baseline TEXT, PRIMARY KEY (session_id, as_of_seq));
    `);
    for (const session of sessions) {
      db.prepare('INSERT INTO session (session_id, header, state) VALUES (?, ?, ?)')
        .run(session.id, JSON.stringify(session.header), session.state);
      if (session.event !== undefined) {
        db.prepare('INSERT INTO event (session_id, seq, body) VALUES (?, 1, ?)')
          .run(session.id, JSON.stringify(session.event));
      }
      if (session.snapshot !== undefined) {
        db.prepare('INSERT INTO checkpoint (session_id, as_of_seq, snapshot, chat_baseline) VALUES (?, 1, ?, NULL)')
          .run(session.id, JSON.stringify(session.snapshot));
      }
    }
  } finally {
    db.close();
  }
}

function read(file: string): { header: Record<string, unknown>; event: Record<string, unknown> | undefined; snapshot: Record<string, unknown> | undefined } {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const session = db.prepare('SELECT header FROM session').get() as { header: string };
    const event = db.prepare('SELECT body FROM event').get() as { body: string } | undefined;
    const checkpoint = db.prepare('SELECT snapshot FROM checkpoint').get() as { snapshot: string } | undefined;
    return {
      header: JSON.parse(session.header),
      event: event === undefined ? undefined : JSON.parse(event.body),
      snapshot: checkpoint === undefined ? undefined : JSON.parse(checkpoint.snapshot),
    };
  } finally {
    db.close();
  }
}

describe('一次性 Binance 执行器 id 迁移', () => {
  it('执行器 id 与账户名里的旧市场键都换成规范键', () => {
    expect(migrateExecutorId('paper:binance:usdm')).toBe('paper:binance:linear-usdt');
    expect(migrateExecutorId('testnet:binance:usdm')).toBe('testnet:binance:linear-usdt');
    expect(migrateExecutorId('live:binance:coinm')).toBe('live:binance:inverse-btc');
    expect(migrateExecutorId('paper:paper-binance-usdm-20261207f')).toBe('paper:paper-binance-linear-usdt-20261207f');
    expect(migrateExecutorId('paper:es_1:paper:binance:usdm')).toBe('paper:es_1:paper:binance:linear-usdt');
  });

  it('幂等：已经是新形状、以及无关字符串原样返回', () => {
    for (const value of [
      'paper:binance:linear-usdt',
      'paper:paper-binance-linear-usdt-20261207f',
      'paper:binance:spot',
      'BINANCE:spot:BTC/USDT',
      'binance-usdm',
    ]) {
      expect(migrateExecutorId(value)).toBe(value);
    }
  });

  it('递归改写值，不动无关字符串', () => {
    expect(migrateValue({
      executorId: 'live:binance:coinm',
      accountId: 'paper:paper-binance-coinm-1',
      note: 'binance coinm 反向合约',
      list: ['paper:binance:usdm'],
    })).toEqual({
      executorId: 'live:binance:inverse-btc',
      accountId: 'paper:paper-binance-inverse-btc-1',
      note: 'binance coinm 反向合约',
      list: ['paper:binance:linear-usdt'],
    });
  });

  it('整库迁移：header / 事件 / 检查点都改，running 跳过，留备份', async () => {
    const root = await workspace();
    const dir = join(root, '.dsh', 'invest', 'executor-sessions');
    const stopped = join(dir, 'es_stopped', 'session.sqlite');
    const running = join(dir, 'es_running', 'session.sqlite');
    await mkdir(join(dir, 'es_stopped'), { recursive: true });
    await mkdir(join(dir, 'es_running'), { recursive: true });
    const header = {
      accounts: [{
        executorId: 'paper:binance:usdm',
        accountId: 'paper:paper-binance-usdm-20261207f',
        accountRef: 'paper:es_stopped:paper:binance:usdm',
      }],
    };
    const event = { executorId: 'paper:binance:usdm', accountId: 'paper:paper-binance-usdm-20261207f' };
    const snapshot = { accounts: { 'paper:paper-binance-usdm-20261207f': { equity: 10000 } } };
    seed(stopped, [{ id: 'es_stopped', state: 'stopped', header, event, snapshot }]);
    seed(running, [{ id: 'es_running', state: 'running', header }]);

    const first = execFileSync(process.execPath, [SCRIPT, root, '--write'], { cwd: PACKAGE }).toString();
    expect(first).toContain('跳过（running）: es_running');

    const migrated = read(stopped);
    expect(migrated.header).toEqual({
      accounts: [{
        executorId: 'paper:binance:linear-usdt',
        accountId: 'paper:paper-binance-linear-usdt-20261207f',
        accountRef: 'paper:es_stopped:paper:binance:linear-usdt',
      }],
    });
    expect(migrated.event).toEqual({
      executorId: 'paper:binance:linear-usdt',
      accountId: 'paper:paper-binance-linear-usdt-20261207f',
    });
    expect(migrated.snapshot).toEqual({ accounts: { 'paper:paper-binance-linear-usdt-20261207f': { equity: 10000 } } });
    expect(read(running).header).toEqual(header);
    expect(await readFile(`${stopped}.bak-executor-id`)).toBeTruthy();

    const again = execFileSync(process.execPath, [SCRIPT, root, '--write'], { cwd: PACKAGE }).toString();
    expect(again).toContain('{"write":true,"header":0,"events":0,"checkpoints":0,"skippedRunning":1}');
  });
});
