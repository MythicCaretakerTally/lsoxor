/**
 * 一个最小的 Viben 上游替身,给 dsh-invest-provider-viben 的 e2e 用。
 *
 * 只实现插件真正会打到的五条路由,形状与 `apps/web` 在 2026-11 的实现一致
 * (`moment` 嵌套、`items[].rank`、`{query,count}`)。它不是 Viben 的模拟器:
 * 没有数据库、没有分页游标语义、也不校验 CSRF —— 目的只有一个,
 * 让「登录 → 关注 / 发现 / 推荐 / 热榜」这条链路在真实 DSH 页面里跑起来。
 *
 * @module e2e/fixtures/mock-viben
 */

import { createServer } from 'node:http';

/** 演示账号(与故事里输入的一致)。 */
export const DEMO_EMAIL = 'demo@viben.test';
export const DEMO_PASSWORD = 'viben';

/** 浏览器 OAuth 回调里带的 bearer(JWE 的替身)。 */
const BEARER = 'mock-bearer';

/** 一页动态。 */
function feedItems(feedType) {
  const now = Date.now();
  const rows = [
    ['今天只做了一笔 BTC 的日内。把杠杆降下来之后,回撤曲线终于像一条曲线了。', '兮尘', 'xichen', ['btc', 'risk'], 3],
    ['新的工作流:先用 viben 记想法,周末再整理成长文。', '林深', 'linshen', ['workflow'], 8],
    ['ETH 的周线结构还没走坏,别急。', 'Ada', 'ada', ['eth'], 26],
    ['复盘:这周最大的错误不是止损,是没有按计划加仓。', '周舟', 'zhouzhou', ['review'], 30],
    ['把自选从 40 个砍到 8 个,注意力立刻回来了。', '小满', 'xiaoman', ['watchlist'], 52],
    ['宏观日历提醒:周三 CPI。', '陈默', 'chenmo', ['macro'], 70],
  ];
  return rows.map(([body, name, handle, topics, hours], index) => ({
    moment: {
      id: `${feedType}-${index + 1}`,
      body: feedType === 'following' ? `[关注] ${body}` : body,
      created_at: new Date(now - hours * 3_600_000).toISOString(),
      like_count: 12 + index * 3,
      comment_count: 2 + index,
      repost_count: index,
    },
    author: {
      user_slug: handle,
      display_name: name,
      avatar_url: null,
    },
    topics,
    attachments: index === 0 ? [{ title: '本周回撤曲线' }] : [],
  }));
}

/** 排名快照。 */
function rankingItems() {
  return [
    { rank: 1, title: '一周复盘:我如何把回撤压到 3%', description: '兮尘 · 风险管理', read_url: '/demo/p1?tab=read' },
    { rank: 2, title: '从零搭一套自选表', description: '小满 · 工具', read_url: '/xiaoman/p2?tab=read' },
    { rank: 3, title: 'AI 交易助手的一年', description: 'Ada · 复盘', read_url: '/ada/p3?tab=read' },
    { rank: 4, title: '波动率与仓位', description: '林深 · 方法', read_url: '/linshen/p4?tab=read' },
    { rank: 5, title: '读财报的三条捷径', description: '陈默 · 基本面', read_url: '/chenmo/p5?tab=read' },
  ];
}

/** 发 JSON。 */
function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(body));
}

/** 读 JSON body。 */
async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (chunks.length === 0) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return undefined;
  }
}

/** 请求带没带我们的会话 cookie 或 bearer。 */
function signedIn(req) {
  if ((req.headers.authorization ?? '') === `Bearer ${BEARER}`) return true;
  return /(?:^|;\s*)session=mock-session/.test(req.headers.cookie ?? '');
}

/**
 * 起一个替身上游。
 * @param {{ port?: number }} options - 端口(0 表示随机)。
 * @returns {Promise<{ url: string, close(): Promise<void> }>} 地址与关闭函数。
 */
export async function startMockViben(options = {}) {
  /** 当前登录用户:登录/注册都会替换它;退出清掉。 */
  let currentUser = {
    id: 'u-mock',
    username: 'demo',
    userSlug: 'demo',
    displayName: '兮尘',
    avatarUrl: null,
  };
  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://mock-viben.local');
      const method = (req.method ?? 'GET').toUpperCase();

      if (url.pathname === '/api/auth/login' && method === 'POST') {
        const body = await readJson(req);
        if (body?.email === DEMO_EMAIL && body?.password === DEMO_PASSWORD) {
          currentUser = {
            id: 'u-mock',
            username: 'demo',
            userSlug: 'demo',
            displayName: '兮尘',
            avatarUrl: null,
          };
          send(res, 200, { success: true }, {
            'set-cookie': 'session=mock-session; Path=/; HttpOnly; SameSite=Lax',
          });
          return;
        }
        send(res, 401, { error: 'Invalid credentials' });
        return;
      }

      if (url.pathname === '/api/auth/register' && method === 'POST') {
        const body = await readJson(req);
        const username = typeof body?.username === 'string' ? body.username : '';
        const password = typeof body?.password === 'string' ? body.password : '';
        if (!/^[A-Za-z_][A-Za-z0-9_-]{2,29}$/.test(username) || password.length < 8) {
          send(res, 400, { error: 'Invalid input', details: [] });
          return;
        }
        if (username === 'taken') {
          send(res, 400, { error: 'Email or username already taken' });
          return;
        }
        currentUser = {
          id: `u-${username}`,
          username,
          userSlug: username,
          displayName: typeof body?.displayName === 'string' && body.displayName.trim() !== ''
            ? body.displayName.trim()
            : username,
          avatarUrl: null,
        };
        send(res, 200, { success: true, userId: currentUser.id }, {
          'set-cookie': 'session=mock-session; Path=/; HttpOnly; SameSite=Lax',
        });
        return;
      }

      /*
       * 浏览器 OAuth 的替身:直接把 session(base64url JSON)送回 loopback。
       * 真实 Viben 的桌面端回调也是这个形状。
       */
      if ((url.pathname === '/api/auth/github' || url.pathname === '/api/auth/google') && method === 'GET') {
        const redirect = url.searchParams.get('redirect_uri');
        if (!redirect) { send(res, 400, { error: 'redirect_uri required' }); return; }
        if (currentUser === undefined) {
          currentUser = {
            id: 'u-mock',
            username: 'demo',
            userSlug: 'demo',
            displayName: '兮尘',
            avatarUrl: null,
          };
        }
        const payload = Buffer.from(JSON.stringify({
          user: currentUser,
          accessToken: BEARER,
          refreshToken: null,
          expiresAt: Date.now() + 7 * 24 * 3_600_000,
        })).toString('base64url');
        const target = new URL(redirect);
        target.searchParams.set('session', payload);
        res.writeHead(302, { location: target.toString(), 'cache-control': 'no-store' });
        res.end();
        return;
      }

      if (url.pathname === '/api/auth/logout' && method === 'POST') {
        currentUser = undefined;
        send(res, 200, { success: true }, { 'set-cookie': 'session=; Path=/; Max-Age=0' });
        return;
      }

      if (url.pathname === '/api/auth/info' && method === 'GET') {
        if (!signedIn(req)) { send(res, 200, { user: undefined }); return; }
        send(res, 200, { user: currentUser ?? undefined });
        return;
      }

      if (url.pathname === '/api/moments/feed' && method === 'GET') {
        const feedType = url.searchParams.get('feed_type') ?? 'latest';
        if (feedType === 'following' && !signedIn(req)) {
          send(res, 401, { error: 'login_required' });
          return;
        }
        send(res, 200, {
          items: feedItems(feedType),
          next_cursor: null,
          has_more: false,
          feed_type: feedType,
          fallback_feed_type: null,
        });
        return;
      }

      if (url.pathname === '/api/rankings/published_page' && method === 'GET') {
        send(res, 200, {
          ranking_key: 'published_page',
          time_window: '7d',
          items: rankingItems(),
          next_cursor: null,
          has_more: false,
        });
        return;
      }

      if (url.pathname === '/api/search/hot' && method === 'GET') {
        send(res, 200, [
          { query: '回撤', count: 42 },
          { query: '仓位管理', count: 31 },
          { query: 'BTC', count: 27 },
        ]);
        return;
      }

      send(res, 404, { error: 'not_found' });
    })().catch((error) => {
      send(res, 500, { error: error instanceof Error ? error.message : String(error) });
    });
  });

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(options.port ?? 0, '127.0.0.1', resolveListen);
  });
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : options.port ?? 0;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolveClose) => { server.close(() => { resolveClose(); }); }),
  };
}
