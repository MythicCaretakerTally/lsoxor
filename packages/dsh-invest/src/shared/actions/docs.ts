// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 动作的自描述补充：成功形状、示例、失败码与联动。
 *
 * 参数 schema 留在各动作自己的定义里（它和实现同处一处，改实现时看得见）。
 * 这里补的是「跑一次才知道」的那部分：`returns` 说明成功结果的形状，`links`
 * 说明这一步之后通常接哪个动作。动作自己声明了同名字段时以动作为准。
 *
 * @module dsh-invest/shared/actions/docs
 */

/** 一个动作补充的那几行说明。 */
export interface ActionDoc {
  /** 成功结果的形状（JSON Schema 片段）。 */
  readonly returns?: Readonly<Record<string, unknown>>;
  /** 一条可直接套用的参数示例。 */
  readonly examples?: readonly unknown[];
  /** 常伴随这个动作出现的失败码。 */
  readonly errors?: readonly string[];
  /** 联动：这一步前后通常接哪些动作。 */
  readonly links?: readonly string[];
}

const RECEIPT: Record<string, unknown> = {
  type: 'object',
  description: '受理回执；状态变化以对应查询动作为准',
  properties: { ok: { type: 'boolean' } },
};

const LIST: Record<string, unknown> = {
  type: 'object',
  description: '列表与 revision',
  properties: { items: { type: 'array', items: { type: 'object' } }, revision: { type: 'string' } },
};

const EXEC = 'paper:binance:linear-usdt';

/** 按名字查的补充文档。 */
export const ACTION_DOCS: Readonly<Record<string, ActionDoc>> = Object.freeze({
  /* ---- 账户 ---- */
  'account.list': { returns: LIST, links: ['account.status', 'account.positions'] },
  'account.status': {
    returns: { type: 'object', description: '账户详情与资金摘要；paper 账户不在这一面' },
    links: ['account.positions', 'account.summary'],
  },
  'account.create': {
    examples: [{
      venue: 'binance', mode: 'paper', kind: 'perp',
      accountId: 'paper:paper-binance-linear-usdt-20261208a', initialCash: 10000, leverage: 3,
    }],
    returns: { type: 'object', description: '新建账户；随后用 account.test 验证连通' },
    links: ['account.test', 'executor.create'],
    errors: ['bad-args', 'strategy-in-use'],
  },
  'account.update': { returns: { type: 'object', description: '更新后的账户' }, links: ['account.status'] },
  'account.remove': { returns: RECEIPT, links: ['account.list'] },
  'account.test': {
    returns: { type: 'object', description: '连通性结果与失败原因' },
    links: ['account.status', 'provider.configure'],
    errors: ['bad-args', 'data-unavailable'],
  },
  'account.positions': {
    returns: { type: 'object', description: '按 accountId 分页的持仓;total/hasMore;默认 20 条' },
    links: ['account.summary', 'order.place'],
  },
  'account.summary': { returns: { type: 'object', description: '持仓摘要与风险字段' }, links: ['portfolio.status'] },
  'account.setMarginMode': { returns: RECEIPT, links: ['executor.snapshot'] },
  'account.setPositionMode': { returns: RECEIPT, links: ['executor.snapshot'] },

  /* ---- 策略 ---- */
  'strategy.list': {
    returns: { type: 'object', description: '策略摘要行 + total;完整风控配置用 detail:"full" 或 strategy.status' },
    links: ['strategy.status', 'strategy.create'],
  },
  'strategy.status': { returns: { type: 'object', description: '策略定义、版本与挂载状态' }, links: ['strategy.update', 'strategy.attach'] },
  'strategy.create': {
    examples: [{ name: '美股永续 1h 突破动量', universe: ['NVDAUSDT'], riskRuleId: 'full-access' }],
    returns: { type: 'object', description: '新策略；带 strategyId 与 revision' },
    links: ['strategy.update', 'strategy.attach', 'executor.create'],
    errors: ['bad-args', 'strategy-in-use'],
  },
  'strategy.update': {
    returns: { type: 'object', description: '新版本号与 revision；旧 revision 失效' },
    links: ['strategy.status', 'strategy.attach'],
    errors: ['bad-args', 'stale-revision', 'strategy-in-use'],
  },
  'strategy.remove': { returns: RECEIPT, links: ['strategy.list'], errors: ['strategy-in-use'] },
  'strategy.document.get': { returns: { type: 'object', description: 'strategy.md 的相对/绝对路径、字节数与行数;正文直接读文件' }, links: ['strategy.document.set'] },
  'strategy.document.set': { returns: { type: 'object', description: '写入后的路径' }, links: ['strategy.document.get'], errors: ['stale-revision'] },
  'strategy.signal.get': { returns: { type: 'object', description: 'signal.pine 的路径、配置与大小；未配置时 configured=false' }, links: ['strategy.signal.set'] },
  'strategy.signal.set': { returns: { type: 'object', description: '写入路径、配置与字符数；只影响之后创建的执行会话' }, links: ['strategy.signal.get', 'executor.create'], errors: ['script-error'] },
  'strategy.signal.remove': { returns: RECEIPT, links: ['strategy.signal.get'] },
  'strategy.files': { returns: { type: 'object', description: '目录相对/绝对路径与文件清单(名称、大小、mtime)' }, links: ['strategy.document.get'] },
  'strategy.attach': { returns: { type: 'object', description: '挂载结果；同策略二次挂载会被拒' }, links: ['executor.create', 'executor.snapshot'], errors: ['strategy-in-use', 'blocked-session'] },
  'strategy.detach': { returns: RECEIPT, links: ['strategy.attach'] },
  'strategy.nav': { returns: { type: 'object', description: '降采样后的净值点(默认 30,detail:"full" 到 1000)' }, links: ['portfolio.status'] },

  /* ---- 组合 / 资金 ---- */
  'portfolio.list': { returns: { type: 'object', description: '组合切片摘要(含持仓数);持仓明细用 portfolio.status 或 detail:"full"' }, links: ['portfolio.status'] },
  'portfolio.status': { returns: { type: 'object', description: '组合快照与盈亏' }, links: ['allocation.list'] },
  'allocation.list': { returns: { type: 'object', description: '分配项与 revision' }, links: ['allocation.replace'] },
  'allocation.replace': {
    examples: [{ allocations: [{ assetClass: 'equity', weight: 0.4 }] }],
    returns: { type: 'object', description: '替换后的分配项与 revision' },
    links: ['allocation.list'],
    errors: ['bad-args', 'stale-revision'],
  },

  /* ---- 执行会话 ---- */
  'executor.sessions': { returns: LIST, links: ['executor.snapshot'] },
  'executor.snapshot': {
    returns: {
      type: 'object',
      description: '会话视图(默认精简)：账户、持仓、挂单、actions、inbox、clock、reconcile；positions 默认尾页',
      properties: {
        executorSessionId: { type: 'string' },
        status: { type: 'string', enum: ['running', 'stopped'] },
        positions: { type: 'array', items: { type: 'object' } },
        actions: { type: 'array', items: { type: 'object' } },
      },
    },
    links: ['executor.actions', 'executor.inbox', 'order.place'],
  },
  'executor.actions': { returns: { type: 'array', description: '这条会话能提交的 action（含 inputSchema/target）' }, links: ['executor.submit'] },
  'executor.inbox': {
    examples: [{ executorSessionId: 'es_xxx' }, { executorSessionId: 'es_xxx', status: 'settled' }],
    returns: { type: 'object', description: '动作回执：items 摘要行 + total；默认 pending 尾页 20' },
    links: ['executor.submit'],
  },
  'executor.create': {
    examples: [{
      accounts: [{
        executorId: EXEC, accountId: 'paper:paper-binance-linear-usdt-20261208a',
        accountRef: 'paper:paper-binance-linear-usdt-20261208a', pluginId: 'binance',
        venue: 'binance', kind: 'perp', mode: 'paper', leverage: 3,
        marginMode: 'cross', positionMode: 'one-way', initialCash: 10000,
      }],
      purpose: 'strategy', riskMode: 'full-access', strategyId: 'strat_xxx',
    }],
    returns: {
      type: 'object',
      description: '新会话视图（等同 executor.snapshot）',
      properties: { executorSessionId: { type: 'string' }, status: { type: 'string' } },
    },
    links: ['executor.actions', 'order.place'],
    errors: ['bad-args', 'strategy-in-use'],
  },
  'executor.submit': {
    links: ['executor.snapshot', 'executor.inbox', 'order.sync'],
    errors: ['bad-args', 'action-unknown', 'blocked-session', 'timeout'],
  },
  'executor.subscribe': { returns: RECEIPT, links: ['executor.unsubscribe'], errors: ['bad-args', 'unsupported'] },
  'executor.unsubscribe': { returns: RECEIPT, links: ['executor.subscribe'] },
  'executor.link': { returns: RECEIPT, links: ['executor.snapshot'] },
  'executor.unlink': { returns: RECEIPT, links: ['executor.link'] },
  'executor.reconcile': {
    returns: {
      type: 'object',
      description: '一轮对账的计数',
      properties: { checked: { type: 'integer' }, drift: { type: 'integer' }, resolved: { type: 'integer' }, failed: { type: 'integer' } },
    },
    links: ['executor.snapshot'],
    errors: ['bad-args'],
  },
  'executor.stop': { returns: RECEIPT, links: ['executor.sessions'] },

  /* ---- 订单（执行器动作，经 executor.submit 提交） ---- */
  'order.place': { links: ['order.sync', 'executor.snapshot', 'order.cancel'] },
  'order.cancel': { links: ['executor.snapshot'] },
  'order.sync': { links: ['executor.snapshot'] },
  subscribe: { links: ['unsubscribe', 'executor.snapshot'] },
  unsubscribe: { links: ['subscribe'] },
  'trigger.define': { links: ['trigger.arm', 'executor.subscribe'] },
  'trigger.arm': { links: ['trigger.disarm'] },
  'trigger.disarm': { links: ['trigger.arm'] },

  /* ---- 行情 / 下载 ---- */
  'download.markets': { returns: LIST, links: ['download.symbols'] },
  'download.symbols': { returns: LIST, links: ['download.create'] },
  'download.create': {
    examples: [{ venue: 'binance', marketType: 'linear-usdt', symbols: ['NVDAUSDT'], timeframe: '1h', from: '2026-01-01', to: '2026-12-07' }],
    returns: { type: 'object', description: 'intent 摘要（id、状态、进度）' },
    links: ['download.wait', 'download.status', 'download.series'],
    errors: ['bad-args', 'read-only'],
  },
  'download.list': { returns: { type: 'object', description: 'Intent 摘要行 + total/stateCounts + nextCursor;detail:"full" 带 target/selector' }, links: ['download.status'] },
  'download.status': { returns: { type: 'object', description: '单个 intent 的状态与进度' }, links: ['download.wait', 'download.cancel'] },
  'download.progress': { returns: { type: 'object', description: '进度与预计剩余' }, links: ['download.status'] },
  'download.series': { returns: { type: 'object', description: '已落盘的序列与分页' }, links: ['chart.bars'] },
  'download.delete': { returns: RECEIPT, links: ['download.list'] },
  'download.extend': { returns: { type: 'object', description: '新的 intent 与被替换的 id' }, links: ['download.wait'] },
  'download.storage': { returns: { type: 'object', description: '占用与配额' }, links: ['download.list'] },
  'download.reindex': { returns: RECEIPT, links: ['download.status'] },
  'download.compact': { returns: { type: 'object', description: '压缩后状态' }, links: ['download.storage'] },
  'download.wait': { returns: { type: 'object', description: '等到目标状态的 intent 摘要' }, links: ['download.series'], errors: ['timeout'] },
  'chart.list': { returns: LIST, links: ['chart.bars'] },
  'chart.get_state': {
    returns: { type: 'object', description: '标的/周期/revision/计数与 chart.json 绝对路径;include 或 detail:"full" 放大' },
    links: ['chart.bars'],
  },
  'chart.bars': {
    examples: [{ limit: 60 }, { limit: 60, offset: 60 }],
    returns: { type: 'object', description: '最近 N 根 K 线(默认 30;offset 往更早翻页)' },
    links: ['chart.screenshot'],
    errors: ['bad-args', 'data-unavailable'],
  },
  'chart.backtest.run': {
    examples: [{
      source: '//@version=6\nstrategy("MA", initial_capital=100000)\nstrategy.entry("L", strategy.long)',
      from: '2025-01-01', to: '2025-12-31', wait: false,
    }, { study: 's1', from: '2025-01-01', to: '2025-12-31' }],
    returns: {
      type: 'object',
      description: '完成时 status=done、run、metrics、reportAppended;仍在跑时 status=running、jobId,完成后摘要会投回本会话',
    },
    links: ['chart.backtest.status', 'chart.backtest.result', 'chart.apply_script'],
    errors: ['bad-args', 'engine-missing', 'data-unavailable', 'script-error'],
  },
  'chart.backtest.status': {
    returns: { type: 'object', description: '后台任务状态与结果摘要;或按 run 返回完成摘要' },
    links: ['chart.backtest.result', 'chart.backtest.list'],
  },
  'chart.backtest.result': {
    examples: [{ run: 'main-20261213-120000000', trades: 20, equity: 24 }],
    returns: { type: 'object', description: '指标全量,成交与净值采样;tradeCount 是总成交数' },
    links: ['chart.backtest.run', 'chart.apply_script'],
    errors: ['bad-args'],
  },
  'chart.backtest.list': {
    returns: { type: 'object', description: '图上的回测报告、本会话后台任务与 backtest.sqlite 运行索引;按时间倒序' },
    links: ['chart.backtest.result', 'chart.backtest.run'],
  },
  'chart.screenshot': { returns: { type: 'object', description: '截图文件路径' }, links: ['chart.bars'], errors: ['client-unavailable', 'ui-not-ready'] },
  'detail.providers': { returns: LIST, links: ['detail.read'] },
  'detail.read': {
    examples: [{ venue: 'binance', ticker: 'NVDAUSDT', market: 'linear-usdt', section: 'quote' }],
    returns: { type: 'object', description: '按 section 的详情数据;资讯/公告默认 10 条且不带摘要(include:["summary"])' },
    links: ['detail.providers', 'chart.bars'],
    errors: ['bad-args', 'data-unavailable'],
  },
  'detail.open': { returns: RECEIPT, links: ['detail.read'] },
  'detail.close': { returns: RECEIPT, links: ['detail.open'] },
  'detail.state': { returns: { type: 'object', description: '当前详情页状态' }, links: ['detail.open'] },
  'detail.chart.screenshot': { returns: { type: 'object', description: '截图文件路径' }, links: ['detail.open'], errors: ['client-unavailable'] },

  /* ---- 设置 / 数据源 ---- */
  'source.list': { returns: { type: 'object', description: '一页数据源 + total/counts;query/assetClass/marketType 收窄' }, links: ['source.configure'] },
  'source.configure': {
    examples: [{ id: 'binance', values: { apiKey: '…' } }],
    returns: { type: 'object', description: '配置后的源（凭据只回掩码）' },
    links: ['source.list', 'provider.configure', 'account.test'],
    errors: ['bad-args'],
  },
  'settings.get': { returns: { type: 'object', description: '当前设置与 revision' }, links: ['settings.set'] },
  'settings.set': { returns: { type: 'object', description: '写入后的设置' }, links: ['settings.get'], errors: ['stale-revision'] },
  'provider.list': { returns: { type: 'object', description: 'provider 摘要行 + total/counts;id 或 detail:"full" 才带字段与脱敏 secret 状态' }, links: ['provider.configure'] },
  'provider.configure': {
    examples: [{ id: 'binance', values: { apiKey: '…', secret: '…' } }],
    returns: { type: 'object', description: '配置结果；secret 只写不读' },
    links: ['provider.list', 'account.test'],
    errors: ['bad-args'],
  },
  'update.check': { returns: { type: 'object', description: '版本比较结果' } },

  /* ---- 自选 ---- */
  'watchlist.list': {
    returns: { type: 'object', description: '分组摘要与计数；include 带 items 时再加条目页与 revision' },
    links: ['watchlist.add', 'detail.read'],
  },
  'watchlist.add': {
    examples: [{ venue: 'binance', ticker: 'NVDAUSDT', market: 'linear-usdt', family: 'perp' }],
    returns: RECEIPT,
    links: ['watchlist.list', 'chart.bars'],
    errors: ['bad-args'],
  },
  'watchlist.remove': { returns: RECEIPT, links: ['watchlist.list'] },
  'watchlist.move': { returns: RECEIPT, links: ['watchlist.list'] },
  'watchlist.pin': { returns: RECEIPT, links: ['watchlist.list'] },
  'watchlist.group.add': { returns: RECEIPT, links: ['watchlist.group.rename', 'watchlist.list'] },
  'watchlist.group.rename': { returns: RECEIPT, links: ['watchlist.group.add'] },
  'watchlist.group.remove': { returns: RECEIPT, links: ['watchlist.list'] },

  /* ---- 首页卡片 ---- */
  'home.cards.list': { returns: { type: 'object', description: '卡片摘要行(位置/启停/跨度);detail:"full" 带 dataset/variants/描述' }, links: ['home.cards.set'] },
  'home.cards.set': { returns: RECEIPT, links: ['home.cards.list'] },
  'home.cards.reset': { returns: RECEIPT, links: ['home.cards.list'] },

  /* ---- 画布 ---- */
  'canvas.list': { returns: LIST, links: ['canvas.get'] },
  'canvas.create': { examples: [{ title: '我的研究板' }], returns: { type: 'object', description: '新画布与 id' }, links: ['canvas.get', 'canvas.connect'] },
  'canvas.get': { returns: { type: 'object', description: '画布内容与 revision' }, links: ['canvas.create'] },
  'canvas.rename': { returns: RECEIPT, links: ['canvas.get'] },
  'canvas.delete': { returns: RECEIPT, links: ['canvas.list'] },
  'canvas.connect': { returns: RECEIPT, links: ['canvas.get', 'canvas.disconnect'] },
  'canvas.disconnect': { returns: RECEIPT, links: ['canvas.connect'] },

  /* ---- 画像 / 回测 ---- */
  'profile.get': { returns: { type: 'object', description: '投资画像' }, links: ['profile.set'] },
  'profile.set': { returns: RECEIPT, links: ['profile.get'] },
  'backtest.engines': { returns: LIST, links: ['backtest.estimate'] },
  'backtest.estimate': { returns: { type: 'object', description: '数据量与耗时估算' }, links: ['backtest.run'], errors: ['data-unavailable'] },
  'backtest.run': {
    examples: [{ strategyId: 'strat_xxx', from: '2026-01-01', to: '2026-12-01', timeframe: '1h' }],
    returns: { type: 'object', description: '回测结果与统计' },
    links: ['strategy.nav'],
    errors: ['bad-args', 'data-unavailable'],
  },

  /* ---- 其他 ---- */
  'client.error': { returns: RECEIPT },
  'contextMenu.icon': { returns: RECEIPT, errors: ['client-unavailable'] },
  'shell.overlay': { returns: RECEIPT, errors: ['client-unavailable', 'ui-not-ready'] },
  'plugins.bundle.config': { returns: RECEIPT },
  'live.detach': { returns: RECEIPT },
});
