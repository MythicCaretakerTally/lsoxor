// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 英文界面字典(与中文键集合逐条对齐)。
 *
 * @module dsh-invest-provider-viben/client/i18nEn
 */

import type { DictKey } from './i18nZh.ts';

export const DICT_EN = {
  'tab.following': 'Following',
  'tab.discover': 'Discover',
  'tab.recommended': 'For you',
  'tab.hot': 'Trending',



  'auth.signIn': 'Sign in',

  'feed.loading': 'Loading…',
  'feed.empty': 'Nothing here yet',
  'feed.emptyHint': 'Follow some creators, or switch to Discover.',
  'feed.searchEmpty': 'No matching items',
  'feed.searchEmptyHint': 'Try another word, or clear the search.',
  'feed.error': 'Could not load the feed',
  'feed.retry': 'Retry',
  'feed.more': 'Load more',
  'feed.loadingMore': 'Loading…',
  'feed.open': 'Open original',
  'feed.stats': '{likes} likes · {comments} comments',
  'feed.loginRequired': 'Sign in to see Following',

  'hot.loading': 'Loading trending…',
  'hot.empty': 'No trending data yet',
  'hot.emptyHint': 'The deployment has not produced a ranking snapshot yet; check again later.',
  'hot.error': 'Could not load trending',
  'hot.retry': 'Retry',
  'hot.source.hotSearch': 'No ranking snapshot yet — showing hot searches',
  'hot.open': 'Open',



  'error.network': 'Network unreachable — check the Viben base URL',
  'error.login-required': 'Sign-in required',
  'error.rateLimited': 'Too many attempts; try again later',
  'error.feed-failed': 'Could not load the feed',
  'error.hot-failed': 'Could not load trending',
  'error.server': 'The deployment is temporarily unavailable',
  'error.unknown': 'Unknown error',
} satisfies Record<DictKey, string>;
