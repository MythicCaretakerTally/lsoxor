// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 七张东财卡片的界面文案(中文,key 集合的真源)。
 *
 * 卡片由首页的画布画外框;这里只有 body 里看得到的文字 —— 状态、列名、单位与详情
 * 的标题。板块名/股票名/涨跌数字是数据,不进字典。英文那份用 `satisfies
 * Record<DictKey, string>` 钉住奇偶性:漏一条或多一条都是编译错误。
 *
 * @module dsh-invest-provider-eastmoney/client/i18nZh
 */

export const DICT_ZH = {
  'state.loading': '加载中…',
  'state.empty': '暂无数据',
  'state.error': '加载失败',
  'state.retry': '重试',
  'state.stale': '行情可能已过期',



  'list.countValue': '{count} 条',
  'stRisk.count': '风险警示',
  'stRisk.name': '名称',
  'stRisk.change': '涨跌幅',
  'stRisk.unit': '{count} 只',
  'stRisk.scope': '沪深京',
  'stRisk.limitUp': '涨停',
  'stRisk.limitDown': '跌停',
  'lockup.count': '待解禁',
  'lockup.name': '名称',
  'lockup.date': '解禁日',
  'lockup.shares': '解禁股数',
  'lockup.ratio': '占总股本',
  'lockup.unit': '{count} 批',
  'lockup.window': '{from} → {to}',
  'lockup.soon': '{count} 天后',
  'lockup.today': '今日',
  'lockup.tomorrow': '明日',
  'lockup.sharesShort': '解禁 {amount}',
  'lhb.count': '上榜',
  'lhb.date': '交易日',
  'lhb.name': '名称 / 原因',
  'lhb.netBuy': '净买入',
  'lhb.change': '涨跌幅',
  'lhb.unit': '{count} 条',
  'lhb.session': '交易日 {date}',
  'lhb.today': '今日 {pct}',
  'monitor.count': '重点监控',
  'monitor.name': '名称',
  'monitor.window': '监控期',
  'monitor.unit': '{count} 条',
  'monitor.scope': '交易所名单',
  'monitor.remaining': '剩 {count} 天',
  'monitor.lastDay': '今日结束',
  'monitor.upcoming': '未开始',
  'monitor.ended': '已结束',
  'anomaly.count': '异动',
  'anomaly.date': '统计日',
  'anomaly.name': '名称',
  'anomaly.deviation': '累计偏离',
  'anomaly.change': '涨跌幅',
  'anomaly.unit': '{count} 条',
  'anomaly.dayWindow': '{days}日',
  'anomaly.today': '今日 {pct}',
  'ipo.count': '新股',
  'ipo.name': '名称',
  'ipo.applyDate': '申购日',
  'ipo.price': '发行价',
  'ipo.unit': '{count} 只',
  'ipo.from': '申购 {date} 起',
  'ipo.status.today': '今日申购',
  'ipo.status.upcoming': '待申购',
  'ipo.status.done': '已申购',
  'ipo.issuePrice': '发行价',
  'ipo.winRate': '中签率 {rate}',



  'ma.date': '日期',
  'ma.name': '交易标的',
  'ma.listed': '上市公司',
  'ma.acquirer': '买方',
  'ma.progress': '进展',
  'ma.amount': '金额',

  'dc.caption': '数据入口',
  'dc.captionHint': '在行情页查看',
  'dc.announcements': '公告',
  'dc.announcementsHint': '新股与公司公告',
  'dc.research': '研报',
  'dc.researchHint': '机构观点与评级',
  'dc.data': '数据',
  'dc.dataHint': '宏观与市场数据',
  'dc.news': '资讯',
  'dc.newsHint': '要闻与 7×24 快讯',
  'dc.note': '入口打开行情页；公告/研报在标的详情查看',


  'detail.ma': '近期并购重组',

  'intraday.title': '分时',
  'intraday.aria': '{ticker} 分时',
  'intraday.price': '最新',
  'intraday.average': '均价',
  'intraday.prevClose': '昨收',
  'intraday.change': '涨跌',
  'intraday.empty': '今日暂无分时。',
  'intraday.unavailable': '分时不可用',
  'intraday.timeout': '分时第一帧等待超时（{seconds}s）。',
  'intraday.loading': '分时加载中…',
  'column.turnover': '换手率',
  'column.pe': '市盈率',
} as const;

/** 一份字典必须覆盖的 key。 */
export type DictKey = keyof typeof DICT_ZH;
