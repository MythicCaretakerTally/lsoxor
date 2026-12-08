// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 24×7 市场的交易日历。
 *
 * 湖驱动与 `lake.caps.calendars` 都必须显式引用一份；不要依赖核心补缺省，
 * 那会让「忘了配日历」与「真的全天开市」不可区分。
 *
 * @module dsh-invest-provider-polymarket/shared/calendar
 */
import type { MarketCalendar } from 'dsh-invest';

/** UTC 全天开市、无休市日。 */
export const TWENTY_FOUR_SEVEN_CALENDAR: MarketCalendar = {
  timezone: 'UTC',
  sessions: [{ open: '00:00', close: '24:00' }],
  holidays: [],
};
