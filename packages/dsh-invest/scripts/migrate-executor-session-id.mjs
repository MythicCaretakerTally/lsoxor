/**
 * 一次性数据迁移：把旧 Binance 执行器 id 改写成规范市场键。
 *
 * 这不是运行时兼容层。核心/provider 只认 `paper:binance:linear-usdt` /
 * `inverse-btc`；旧会话的 header、事件与检查点里可能还写着 `usdm` / `coinm`，
 * 这个脚本把它们全部改掉，改完就不再需要任何按旧 id 兜底的代码。
 *
 * 模拟盘账户的 id 由建会话的一方命名，名字里常带着创建时的市场键
 * （`paper:paper-binance-usdm-20261207f`）。它与执行器 id 出自同一次改名，所以
 * 一起换掉：账户名也是会话列里会显示的字面量，留着旧市场键等于旧名字没迁完。
 *
 * 用法：
 *   node packages/dsh-invest/scripts/migrate-executor-session-id.mjs <workspace...> [--live] [--write]
 *
 * 默认只打印将要改的会话；加 `--write` 才落盘。落盘前用 `VACUUM INTO` 留一份
 * `<session.sqlite>.bak-executor-id`。`running` 会话默认跳过：宿主内存里还是旧 id，
 * 边跑边改写会在下一次 append 时把旧 id 写回来；先停会话（或重启 DSH）再迁。
 */

import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * 旧字面量 → 规范市场键。
 *
 * 前六条是执行器 id，只改完整片段，不碰 provider 内部的 `kind: 'usdm'`；后两条是
 * 账户名里的市场段（`paper:paper-binance-usdm-20261207f` → `...-linear-usdt-...`）。
 */
const RENAMES = [
  ['paper:binance:usdm', 'paper:binance:linear-usdt'],
  ['testnet:binance:usdm', 'testnet:binance:linear-usdt'],
  ['live:binance:usdm', 'live:binance:linear-usdt'],
  ['paper:binance:coinm', 'paper:binance:inverse-btc'],
  ['testnet:binance:coinm', 'testnet:binance:inverse-btc'],
  ['live:binance:coinm', 'live:binance:inverse-btc'],
  ['paper-binance-usdm', 'paper-binance-linear-usdt'],
  ['paper-binance-coinm', 'paper-binance-inverse-btc'],
];

/** 字符串里的旧 id → 新 id；其它内容原样保留。 */
export function migrateExecutorId(value) {
  if (typeof value !== 'string') return value;
  let next = value;
  for (const [from, to] of RENAMES) {
    if (next.includes(from)) next = next.replaceAll(from, to);
  }
  return next;
}

/** 递归改写 JSON 的值与键；对象/数组以外原样返回。 */
export function migrateValue(value) {
  if (typeof value === 'string') return migrateExecutorId(value);
  if (Array.isArray(value)) return value.map((one) => migrateValue(one));
  if (typeof value === 'object' && value !== null) {
    const out = {};
    for (const [key, one] of Object.entries(value)) {
      out[migrateExecutorId(key)] = migrateValue(one);
    }
    return out;
  }
  return value;
}

/** 只解析看起来像 JSON 的文本；坏行返回 undefined（不阻断整库）。 */
function jsonOf(text) {
  if (typeof text !== 'string') return undefined;
  try { return JSON.parse(text); } catch { return undefined; }
}

/** 一个 workspace 里的执行会话库 + 可选的全局 live 库。 */
export async function collectDatabases(root, live = false) {
  const files = [];
  const dir = join(resolve(root), '.dsh', 'invest', 'executor-sessions');
  let entries = [];
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { entries = []; }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const file = join(dir, entry.name, 'session.sqlite');
    if (existsSync(file)) files.push(file);
  }
  if (live) {
    const file = join(homedir(), '.dsh', 'invest', 'live', 'session.sqlite');
    if (existsSync(file)) files.push(file);
  }
  return files;
}

function quote(text) {
  return `'${text.replaceAll("'", "''")}'`;
}

/** 一条库的迁移结果。 */
function migrateDatabase(file, write) {
  const db = new DatabaseSync(file);
  const changed = { header: 0, events: 0, checkpoints: 0, skippedRunning: 0 };
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    const sessions = db.prepare('SELECT session_id, header, state FROM session').all();
    if (write) {
      const backup = `${file}.bak-executor-id`;
      if (!existsSync(backup)) db.exec(`VACUUM INTO ${quote(backup)}`);
    }
    if (write) db.exec('BEGIN IMMEDIATE');
    try {
      for (const row of sessions) {
        const sessionId = String(row.session_id);
        if (row.state === 'running') {
          changed.skippedRunning += 1;
          console.log(`跳过（running）: ${sessionId} @ ${file}`);
          continue;
        }
        const header = jsonOf(row.header);
        if (header !== undefined) {
          const next = migrateValue(header);
          if (JSON.stringify(next) !== JSON.stringify(header)) {
            changed.header += 1;
            console.log(`${write ? '改写' : '将改写'} header: ${sessionId}`);
            if (write) db.prepare('UPDATE session SET header = ? WHERE session_id = ?').run(JSON.stringify(next), sessionId);
          }
        }
        const events = db.prepare('SELECT session_id, seq, body FROM event WHERE session_id = ?').all(sessionId);
        for (const event of events) {
          const body = jsonOf(event.body);
          if (body === undefined) continue;
          const next = migrateValue(body);
          if (JSON.stringify(next) === JSON.stringify(body)) continue;
          changed.events += 1;
          if (write) db.prepare('UPDATE event SET body = ? WHERE session_id = ? AND seq = ?').run(JSON.stringify(next), sessionId, event.seq);
        }
        const checkpoints = db.prepare('SELECT session_id, as_of_seq, snapshot, chat_baseline FROM checkpoint WHERE session_id = ?').all(sessionId);
        for (const checkpoint of checkpoints) {
          const snapshot = jsonOf(checkpoint.snapshot);
          const nextSnapshot = snapshot === undefined ? checkpoint.snapshot : JSON.stringify(migrateValue(snapshot));
          const baseline = jsonOf(checkpoint.chat_baseline);
          const nextBaseline = baseline === undefined ? checkpoint.chat_baseline : JSON.stringify(migrateValue(baseline));
          if (nextSnapshot === checkpoint.snapshot && nextBaseline === checkpoint.chat_baseline) continue;
          changed.checkpoints += 1;
          if (write) {
            db.prepare('UPDATE checkpoint SET snapshot = ?, chat_baseline = ? WHERE session_id = ? AND as_of_seq = ?')
              .run(nextSnapshot, nextBaseline, sessionId, checkpoint.as_of_seq);
          }
        }
      }
      if (write) db.exec('COMMIT');
    } catch (error) {
      if (write) db.exec('ROLLBACK');
      throw error;
    }
  } finally {
    db.close();
  }
  return changed;
}

/** CLI 入口。 */
async function main() {
  const args = process.argv.slice(2);
  const write = args.includes('--write');
  const live = args.includes('--live');
  const dirs = args.filter((one) => !one.startsWith('--'));
  const roots = dirs.length === 0 ? ['.'] : dirs;
  let total = { header: 0, events: 0, checkpoints: 0, skippedRunning: 0 };
  for (const root of roots) {
    for (const file of await collectDatabases(root, live)) {
      console.log(`== ${file}`);
      const changed = migrateDatabase(file, write);
      total = {
        header: total.header + changed.header,
        events: total.events + changed.events,
        checkpoints: total.checkpoints + changed.checkpoints,
        skippedRunning: total.skippedRunning + changed.skippedRunning,
      };
    }
  }
  console.log(JSON.stringify({ write, ...total }));
  if (total.skippedRunning > 0) {
    console.log('有 running 会话被跳过：先停会话（或重启 DSH）再重跑，否则宿主会继续写旧 id。');
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
