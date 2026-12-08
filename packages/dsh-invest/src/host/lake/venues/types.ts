/**
 * venue 驱动契约的宿主再导出。
 *
 * 契约本身在 `shared/lake/driver.ts`，manifest 的 `lake` 切面也用它；这里只保留
 * 一个「市场层归一化形状」的别名，避免注册表类型与市场层类型混用。
 *
 * @module dsh-invest/host/lake/venues/types
 */

import type {
  BarSource,
  MarketMeta,
} from '../../../shared/lake/driver.ts';

export type {
  BarPage,
  BarRequest,
  BarSource,
  FundingPage,
  FundingRecord,
  FundingSeriesKey,
  FundingSource,
  MarketCalendar,
  MarketMeta,
  MarketSession,
  VenueDriver,
  VenueErrorKind,
} from '../../../shared/lake/driver.ts';

/** 归一化一个市场所需的驱动形状。 */
export type MarketDriver = BarSource & Partial<MarketMeta>;
