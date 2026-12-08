/**
 * 详情页图表的数据库存储：`<workspace>/.dsh/invest/detail-chart.sqlite`。
 *
 * 详情页不走图库的 `chart.json`：它表示「当前在看的一只标的」
 * 的看盘状态。每个 `venue:ticker` 一行，值是 VelaWorkspace.getState() 的 JSON。
 * 用户状态，不是缓存 —— 坏库不静默删，读不出来宁可回空让页面用默认状态。
 *
 * @module dsh-invest/host/detail-chart-store
 */

import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** 一条详情图表状态。 */
export interface DetailChartRecord {
  readonly state: unknown;
  readonly updatedAt: number;
}

/** 详情图表状态存储面。 */
export interface DetailChartStore {
  /** 读一只标的；没有或读不出来时 undefined。 */
  read(instrument: string): DetailChartRecord | undefined;
  /** 写一只标的；返回落盘时刻。 */
  write(instrument: string, state: unknown): DetailChartRecord;
}

/** 状态 JSON 的硬上限：详情图状态里不该有图片/二进制。 */
const MAX_STATE_CHARS = 2_000_000;

/**
 * 造一个按文件缓存的详情图表存储。
 * @param options.file - SQLite 文件绝对路径。
 * @param options.warn - 诊断出口。
 * @returns 存储面。
 */
export function createDetailChartStore(options: {
  readonly file: string;
  readonly warn?: (message: string) => void;
}): DetailChartStore {
  const warn = options.warn ?? (() => { /* 没有诊断出口时静默 */ });
  let db: DatabaseSync | undefined;
  let failed = false;

  /** 懒开库；失败只告警一次，后续读回空、写抛错。 */
  function open(): DatabaseSync | undefined {
    if (db !== undefined) return db;
    if (failed) return undefined;
    try {
      mkdirSync(dirname(options.file), { recursive: true });
      const opened = new DatabaseSync(options.file);
      opened.exec('PRAGMA busy_timeout = 1000');
      opened.exec(`
        CREATE TABLE IF NOT EXISTS detail_chart_state (
          instrument TEXT PRIMARY KEY,
          state TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `);
      db = opened;
      return db;
    } catch (error) {
      failed = true;
      warn(`[dsh-invest] 详情图表数据库打不开(${options.file}):${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  }

  function instrumentOf(value: string): string {
    const text = value.trim();
    if (text === '' || text.length > 512 || !text.includes(':')) {
      throw new Error('详情图表 instrument 必须是 venue:ticker，且不超过 512 字符');
    }
    return text;
  }

  return {
    read(instrument) {
      const key = instrumentOf(instrument);
      const opened = open();
      if (opened === undefined) return undefined;
      try {
        const row = opened.prepare('SELECT state, updated_at FROM detail_chart_state WHERE instrument = ?').get(key) as
          | { state?: unknown; updated_at?: unknown }
          | undefined;
        if (row === undefined || typeof row.state !== 'string') return undefined;
        const updatedAt = typeof row.updated_at === 'number' ? row.updated_at : 0;
        try {
          return { state: JSON.parse(row.state) as unknown, updatedAt };
        } catch {
          warn(`[dsh-invest] 详情图表状态不是合法 JSON:${key}`);
          return undefined;
        }
      } catch (error) {
        warn(`[dsh-invest] 读详情图表状态失败(${key}):${error instanceof Error ? error.message : String(error)}`);
        return undefined;
      }
    },

    write(instrument, state) {
      const key = instrumentOf(instrument);
      let text: string;
      try {
        text = JSON.stringify(state);
      } catch (error) {
        throw new Error(`详情图表状态无法序列化:${error instanceof Error ? error.message : String(error)}`);
      }
      if (text.length > MAX_STATE_CHARS) throw new Error('详情图表状态超过 2,000,000 字符');
      const opened = open();
      if (opened === undefined) throw new Error('详情图表数据库不可用');
      const updatedAt = Date.now();
      opened.prepare(`
        INSERT INTO detail_chart_state (instrument, state, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(instrument) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at
      `).run(key, text, updatedAt);
      return { state, updatedAt };
    },
  };
}
