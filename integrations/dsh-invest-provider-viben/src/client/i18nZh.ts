// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 中文界面字典(键集合真源)。英文那份用 `satisfies Record<DictKey, string>` 对齐。
 *
 * @module dsh-invest-provider-viben/client/i18nZh
 */

export const DICT_ZH = {
  'tab.following': '关注',
  'tab.discover': '发现',
  'tab.recommended': '推荐',
  'tab.hot': '热榜',



  'auth.signIn': '登录',

  'feed.loading': '正在读取…',
  'feed.empty': '这里还没有内容',
  'feed.emptyHint': '关注一些创作者,或者切到「发现」看看。',
  'feed.searchEmpty': '没有匹配的条目',
  'feed.searchEmptyHint': '换个词试试,或者清空搜索。',
  'feed.error': '动态读取失败',
  'feed.retry': '重试',
  'feed.more': '加载更多',
  'feed.loadingMore': '正在加载…',
  'feed.open': '查看原文',
  'feed.stats': '{likes} 赞 · {comments} 评论',
  'feed.loginRequired': '登录后查看关注',

  'hot.loading': '正在读取热榜…',
  'hot.empty': '热榜还没有数据',
  'hot.emptyHint': '上游还没有生成榜单快照,稍后再看看。',
  'hot.error': '热榜读取失败',
  'hot.retry': '重试',
  'hot.source.hotSearch': '榜单快照还没生成,当前显示的是热门搜索',
  'hot.open': '打开',



  'error.network': '网络不可达,检查 Viben 部署的地址',
  'error.login-required': '需要先登录',
  'error.rateLimited': '尝试太频繁,稍后再试',
  'error.feed-failed': '动态读取失败',
  'error.hot-failed': '热榜读取失败',
  'error.server': '上游暂时不可用',
  'error.unknown': '未知错误',
} as const;

/** 中文键集合。 */
export type DictKey = keyof typeof DICT_ZH;
