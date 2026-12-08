// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 界面装饰词的**中文键集合真源**。英文那份声明为 `satisfies Record<DictKey, string>`,
 * 少翻一条 / 多留一条都会是编译错误。
 *
 * 卡片类型名与说明也在这里(`type.*`):它们是本插件内置的文案,不是下游的。
 *
 * @module dsh-invest-canvas/client/i18nZh
 */

export const DICT_ZH = {
  'nav.title': '画布',
  'nav.description': '把看什么、怎么摆、什么条件下提醒你,摆成一张自己的投资逻辑图。',

  'canvas.untitled': '未命名画布',
  'canvas.new': '新建画布',
  'canvas.namePlaceholder': '画布名',
  'canvas.rename': '重命名',
  'canvas.renameTitle': '重命名画布',
  'canvas.delete': '删除画布',
  'canvas.deleteTitle': '删除画布',
  'canvas.deleteBody': '删除「{name}」?',
  'canvas.empty': '还没有画布',
  'canvas.emptyHint': '新建一张,把卡片拖到画布上。',
  'canvas.create': '新建',
  'canvas.switcher': '画布列表',
  'canvas.more': '更多',

  'status.saved': '已保存',
  'status.saving': '保存中…',
  'status.dirty': '未保存',
  'status.failed': '保存失败',
  'status.conflict': '画布在别处被改过,已重新载入',

  'board.label': '画布',
  'board.loading': '正在读取画布…',
  'board.empty': '画布是空的',
  'board.emptyHint': '从「加卡」开始。',
  'board.readOnly': '只读',
  'board.readOnlyHint': '在桌面端编辑。',
  'board.workspaceMissing': '没有工作区,画布无法保存',
  'board.workspaceMissingHint': '打开一个会话后再进来。',
  'board.loadFailed': '画布读取失败',
  'board.retry': '重试',

  'toolbar.addCard': '加卡',
  'toolbar.addCardTitle': '加一张卡',
  'toolbar.snap': '吸附',
  'toolbar.zoomIn': '放大',
  'toolbar.zoomOut': '缩小',
  'toolbar.fit': '适应画布',
  'toolbar.zoomValue': '{value}%',

  'card.typeMissing': '缺少卡片类型',
  'card.typeMissingHint': '缺少:{type}',
  'card.agentMissing': '缺少渲染器',
  'card.agentMissingHint': '缺少:{renderer}',
  'card.delete': '删除卡片',
  'card.front': '置顶',
  'card.settings': '卡片设置',
  'card.enabled': '启用',
  'card.disabled': '已停用',
  'card.connect': '从这张卡拉线',
  'card.subscription': '订阅',
  'card.noSubscription': '没有订阅',
  'card.titlePlaceholder': '卡片标题',
  'card.invalidConfig': '配置不是合法 JSON',

  'subscription.title': '数据订阅',
  'subscription.dataset': '数据集 id',
  'subscription.scene': '场景(可选)',
  'subscription.params': '数据集参数(JSON)',
  'subscription.sceneParams': '场景参数(JSON)',
  'subscription.invalidJson': '参数必须是 JSON 对象',
  'subscription.clear': '取消订阅',
  'subscription.apply': '应用',
  'subscription.datasetPlaceholder': '例如 sina:global',
  'subscription.scenePlaceholder': '例如 market:global',

  'addCard.title': '加卡',
  'addCard.empty': '还没有可用的卡片类型',
  'addCard.emptyHint': '装一个注册卡片类型的插件。',
  'addCard.cancel': '取消',
  'addCard.add': '加卡',

  'type.quote': '行情',
  'type.quote.desc': '一份数据集快照(榜单、指数、资金流……)。',
  'type.watchlist': '自选列表',
  'type.watchlist.desc': '一组标的的最新价与涨跌幅。',
  'type.kline': 'K 线',
  'type.kline.desc': '一个标的的行情入口,点开进现有图表。',
  'type.session': '策略 / 执行会话',
  'type.session.desc': '指向一个策略或执行会话的动作卡。',
  'type.note': '笔记',
  'type.note.desc': '写下你的判断。',
  'type.agent': '自定义卡',
  'type.agent.desc': '由下游插件提供渲染。',

  'dataset.empty': '这张卡还没有订阅',
  'dataset.loading': '正在取数…',
  'dataset.error': '数据读取失败',
  'dataset.stale': '数据已过期',
  'dataset.unavailable': '订阅不可用',
  'dataset.noRows': '没有数据',

  'watchlist.empty': '还没有标的',
  'watchlist.edit': '编辑标的',
  'watchlist.apply': '应用',
  'watchlist.placeholder': '标的代码,用逗号分隔',
  'watchlist.open': '打开自选',
  'watchlist.error': '报价读取失败',
  'watchlist.unavailable': '报价面不可用',

  'kline.symbol': '标的',
  'kline.timeframe': '周期',
  'kline.setup': '在卡片设置里填标的与周期',
  'kline.open': '打开图表',
  'kline.price': '最新价',
  'kline.change': '涨跌幅',

  'session.kind.strategy': '策略',
  'session.kind.session': '执行会话',
  'session.open': '打开会话',
  'session.empty': '还没有绑定策略或会话',

  'note.placeholder': '写点什么…',

  'agent.renderer': '渲染器 id',
  'agent.rendererPlaceholder': '下游注册的 renderer id',

  'readonly.title': '只看这一张',
  'readonly.close': '关闭',
  'readonly.hint': '在桌面端编辑。',

  'edge.labelPlaceholder': '连线标签',
  'edge.delete': '断线',
  'edge.connectHint': '拖到另一张卡上完成连线',

  'action.retry': '重试',
  'action.cancel': '取消',
  'action.delete': '删除',
  'action.close': '关闭',
  'action.apply': '应用',

  'error.network': '网络请求失败',
  'error.bad-args': '参数不合法',
  'error.stale-revision': '画布已在别处更新',
  'error.storage-unavailable': '画布存储暂时不可用',
  'error.corrupt': '画布文件读不出来',
  'error.not-found': '没有这个画布',
  'error.unknown': '未知错误',
} as const;

/** 中文键集合;英文必须一一对齐。 */
export type DictKey = keyof typeof DICT_ZH;
