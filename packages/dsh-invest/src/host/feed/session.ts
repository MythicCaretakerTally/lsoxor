/**
 * 交易时段 → 开市窗口：实现已搬到 `shared/venue-session.ts`（客户端也要用）。
 *
 * @module dsh-invest/host/feed/session
 */

export { openWindows, sessionAt, nextOpenAt } from '../../shared/venue-session.ts';
export type { VenueSession } from '../../shared/venue-session.ts';
