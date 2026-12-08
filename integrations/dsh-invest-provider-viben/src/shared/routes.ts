// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 路由表:host 注册与 client 请求用**同一份**常量。
 *
 * 放在 shared 里是为了不让浏览器半 value-import `host/routes.ts`(那会把 Node 侧
 * 的实现拖进客户端产物);这里只有字符串。
 *
 * @module dsh-invest-provider-viben/shared/routes
 */

import { ROUTE_PREFIX } from './descriptor.ts';

/** 本插件的路由表。 */
export const ROUTES = {
  session: `${ROUTE_PREFIX}/session`,
  login: `${ROUTE_PREFIX}/login`,
  register: `${ROUTE_PREFIX}/register`,
  logout: `${ROUTE_PREFIX}/logout`,
  oauthStart: `${ROUTE_PREFIX}/oauth/start`,
  oauthPoll: `${ROUTE_PREFIX}/oauth/poll`,
  oauthCancel: `${ROUTE_PREFIX}/oauth/cancel`,
  feed: `${ROUTE_PREFIX}/feed`,
  hot: `${ROUTE_PREFIX}/hot`,
} as const;
