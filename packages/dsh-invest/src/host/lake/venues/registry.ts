// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * venue 驱动注册表：`(venue, marketType) → driver`。
 *
 * 同一个键重复注册直接抛错——两个实现同时声称覆盖一格，任何选源结果都是猜的。
 *
 * @module dsh-invest/host/lake/venues/registry
 */

import { marketKeyOf } from '../paths.ts';
import type { VenueDriver } from './types.ts';

/** 驱动注册表。 */
export interface VenueRegistry {
  /**
   * 注册一个驱动。
   * @param driver - 实现契约的驱动。
   * @returns 撤销注册(身份检查:不会删掉后来注册的同键驱动)。
   */
  register(driver: VenueDriver): () => void;
  get(venue: string, marketType: string): VenueDriver | undefined;
  list(): readonly VenueDriver[];
}

/** 造一个空注册表。 */
export function createVenueRegistry(): VenueRegistry {
  const drivers: VenueDriver[] = [];
  const byKey = new Map<string, VenueDriver>();
  return {
    register(driver: VenueDriver): () => void {
      if (driver.id === '') throw new TypeError('lake: driver id 不能为空');
      if (driver.bars === undefined) throw new TypeError(`lake: driver ${driver.id} 没有 bars`);
      if (driver.bars.calendar === undefined) {
        throw new TypeError(`lake: driver ${driver.id} 没有交易日历（24x7 市场也要显式声明）`);
      }
      if (driver.marketTypes.length === 0) throw new TypeError(`lake: driver ${driver.id} 没有 marketTypes`);
      if (driver.kinds.length === 0) throw new TypeError(`lake: driver ${driver.id} 没有 kinds`);
      const keys: string[] = [];
      for (const marketType of driver.marketTypes) {
        const key = marketKeyOf(driver.id, marketType);
        if (byKey.has(key)) throw new TypeError(`lake: driver 重复注册 ${key}`);
        keys.push(key);
      }
      for (const key of keys) byKey.set(key, driver);
      drivers.push(driver);
      return () => {
        for (const key of keys) {
          if (byKey.get(key) === driver) byKey.delete(key);
        }
        const index = drivers.indexOf(driver);
        if (index >= 0) drivers.splice(index, 1);
      };
    },
    get(venue: string, marketType: string): VenueDriver | undefined {
      return byKey.get(marketKeyOf(venue, marketType));
    },
    list(): readonly VenueDriver[] {
      return drivers;
    },
  };
}
