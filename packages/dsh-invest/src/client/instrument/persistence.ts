// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 详情实例的持久化：每个模板记住活动 tab，全局实例记住最后一只标的。
 *
 * 键全部走 localStorage；隐私模式/配额满时读写静默失败，界面退回默认值。
 *
 * 键**按当前 agent session 分片**：详情浮层挂在投资 tab 上，「上次开在哪个
 * tab / 哪只标的」属于这一屏会话，切会话后不该把上一个会话的详情页带过来。
 * 没有会话 id 时退回无后缀的键（旧宿主/测试）。
 *
 * @module dsh-invest/client/instrument/persistence
 */

import { isAssetClass } from '../../shared/market/ids.ts';
import { getSessionId } from '../session.ts';
import { sessionScopedKey } from '../session-key.ts';
import type { InstrumentDetailPersistence, InstrumentDetailTarget } from './types.ts';

/** 最小存储面（测试注入内存实现）。 */
export interface DetailStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** 构造参数。 */
export interface DetailPersistenceOptions {
  /** 缺省用 `globalThis.localStorage`；传 null 关闭持久化。 */
  readonly storage?: DetailStorage | null;
  /** 键前缀；缺省 `dsh-invest:detail`。 */
  readonly prefix?: string;
  /** 当前 agent session id；缺省读模块级持有者（测试注入）。 */
  readonly sessionId?: () => string | undefined;
}

const LAST_KEY = 'last';

function defaultStorage(): DetailStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function stringField(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/**
 * 造一个持久化面。
 * @param options - 存储与键前缀。
 * @returns 读写面；坏值一律当没有。
 */
export function createDetailPersistence(options: DetailPersistenceOptions = {}): InstrumentDetailPersistence {
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  const prefix = options.prefix ?? 'dsh-invest:detail';
  const sessionId = options.sessionId ?? getSessionId;
  /** 每次读写时求会话 id：晚到的 id 也要生效，不能在构造时冻死。 */
  const keyOf = (base: string): string => sessionScopedKey(base, sessionId());

  const read = (key: string): string | undefined => {
    if (storage === null) return undefined;
    try {
      const value = storage.getItem(key);
      return value === null || value.trim() === '' ? undefined : value;
    } catch {
      return undefined;
    }
  };

  const write = (key: string, value: string): void => {
    if (storage === null) return;
    try {
      storage.setItem(key, value);
    } catch {
      // 隐私模式/配额:记不住就退回默认值,不影响页面。
    }
  };

  return {
    readTab(persistKey, templateId) {
      return read(keyOf(`${prefix}:tab:${persistKey}:${templateId}`));
    },
    writeTab(persistKey, templateId, tabId) {
      if (tabId.trim() === '') return;
      write(keyOf(`${prefix}:tab:${persistKey}:${templateId}`), tabId);
    },
    readLast() {
      const raw = read(keyOf(`${prefix}:${LAST_KEY}`));
      if (raw === undefined) return undefined;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return undefined;
      }
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
      const record = parsed as Record<string, unknown>;
      const ticker = stringField(record, 'ticker');
      /* 旧记录没有 ticker：完全迁移后不再为它兜底，直接当成没有最后标的。 */
      if (ticker === undefined) return undefined;
      const venue = stringField(record, 'venue');
      const assetClass = record['assetClass'];
      const market = stringField(record, 'market');
      const provider = stringField(record, 'provider');
      const name = stringField(record, 'name');
      const code = stringField(record, 'code');
      return {
        ticker,
        ...(venue === undefined ? {} : { venue }),
        ...(isAssetClass(assetClass) ? { assetClass } : {}),
        ...(market === undefined ? {} : { market }),
        ...(provider === undefined ? {} : { provider }),
        ...(name === undefined ? {} : { name }),
        ...(code === undefined ? {} : { code }),
      };
    },
    writeLast(target: InstrumentDetailTarget) {
      write(keyOf(`${prefix}:${LAST_KEY}`), JSON.stringify(target));
    },
  };
}
