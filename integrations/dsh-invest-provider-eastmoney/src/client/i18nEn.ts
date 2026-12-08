// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 七张东财卡片的界面文案(英文)。
 *
 * `satisfies Record<DictKey, string>` 是奇偶性的唯一守卫:中文加了 key 而这里没跟,
 * 或这里留了中文已经删掉的 key,typecheck 都会红。
 *
 * @module dsh-invest-provider-eastmoney/client/i18nEn
 */

import type { DictKey } from './i18nZh.ts';

export const DICT_EN = {
  'state.loading': 'Loading…',
  'state.empty': 'No data yet',
  'state.error': 'Failed to load',
  'state.retry': 'Retry',
  'state.stale': 'Quotes may be stale',



  'list.countValue': '{count}',
  'stRisk.count': 'At risk',
  'stRisk.name': 'Name',
  'stRisk.change': 'Change',
  'stRisk.unit': '{count} stocks',
  'stRisk.scope': 'SSE · SZSE · BSE',
  'stRisk.limitUp': 'Limit up',
  'stRisk.limitDown': 'Limit down',
  'lockup.count': 'Upcoming',
  'lockup.name': 'Name',
  'lockup.date': 'Date',
  'lockup.shares': 'Shares',
  'lockup.ratio': 'Of total',
  'lockup.unit': '{count} batches',
  'lockup.window': '{from} → {to}',
  'lockup.soon': 'in {count}d',
  'lockup.today': 'Today',
  'lockup.tomorrow': 'Tomorrow',
  'lockup.sharesShort': '{amount} shares',
  'lhb.count': 'Listed',
  'lhb.date': 'Session',
  'lhb.name': 'Name / reason',
  'lhb.netBuy': 'Net buy',
  'lhb.change': 'Change',
  'lhb.unit': '{count} entries',
  'lhb.session': 'Session {date}',
  'lhb.today': 'Today {pct}',
  'monitor.count': 'On watch',
  'monitor.name': 'Name',
  'monitor.window': 'Window',
  'monitor.unit': '{count} entries',
  'monitor.scope': 'Exchange watch list',
  'monitor.remaining': '{count} days left',
  'monitor.lastDay': 'Ends today',
  'monitor.upcoming': 'Not started',
  'monitor.ended': 'Ended',
  'anomaly.count': 'Anomalies',
  'anomaly.date': 'Session',
  'anomaly.name': 'Name',
  'anomaly.deviation': 'Deviation',
  'anomaly.change': 'Change',
  'anomaly.unit': '{count} entries',
  'anomaly.dayWindow': '{days}d',
  'anomaly.today': 'Today {pct}',
  'ipo.count': 'IPOs',
  'ipo.name': 'Name',
  'ipo.applyDate': 'Apply',
  'ipo.price': 'Issue price',
  'ipo.unit': '{count} IPOs',
  'ipo.from': 'Apply from {date}',
  'ipo.status.today': 'Apply today',
  'ipo.status.upcoming': 'Upcoming',
  'ipo.status.done': 'Applied',
  'ipo.issuePrice': 'Issue price',
  'ipo.winRate': 'Win rate {rate}',



  'ma.date': 'Date',
  'ma.name': 'Target',
  'ma.listed': 'Listed co.',
  'ma.acquirer': 'Buyer',
  'ma.progress': 'Progress',
  'ma.amount': 'Amount',

  'dc.caption': 'Data entries',
  'dc.captionHint': 'Browse on Markets',
  'dc.announcements': 'Announcements',
  'dc.announcementsHint': 'New issues and company filings',
  'dc.research': 'Research',
  'dc.researchHint': 'Broker views and ratings',
  'dc.data': 'Data',
  'dc.dataHint': 'Macro and market data',
  'dc.news': 'News',
  'dc.newsHint': 'Headlines and 7×24 flashes',
  'dc.note': 'Opens the market page; announcements/research live in instrument details',


  'detail.ma': 'Recent M&A and restructuring',

  'intraday.title': 'Intraday',
  'intraday.aria': '{ticker} intraday',
  'intraday.price': 'Last',
  'intraday.average': 'Avg',
  'intraday.prevClose': 'Prev close',
  'intraday.change': 'Change',
  'intraday.empty': 'No intraday data for today yet.',
  'intraday.unavailable': 'Intraday unavailable',
  'intraday.timeout': 'Timed out waiting for the first intraday frame ({seconds}s).',
  'intraday.loading': 'Loading intraday…',
  'column.turnover': 'Turnover',
  'column.pe': 'PE',
} satisfies Record<DictKey, string>;
