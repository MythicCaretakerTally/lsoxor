/**
 * Token Plan 的本地 new-api 替身。
 *
 * e2e 只验证「未登录 → 登录 → 余额/模型数 → 宿主模型选择器」这条界面链路;
 * 下游站点用不到真实上游。这里按 `packages/dsh-invest-ai/src/host/upstream.ts`
 * 读取的字段返回固定数据:登录、自述、订阅、模型、token 列表与 key。
 *
 * @module e2e/fixtures/mock-token-plan
 */

import { createServer } from 'node:http';

/** 登录用的固定账号。 */
export const TOKEN_PLAN_USERNAME = 'e2e-token-plan';
export const TOKEN_PLAN_PASSWORD = 'e2e-token-plan';

/** 登录后应出现在宿主模型选择器里的模型。 */
export const TOKEN_PLAN_MODELS = ['deepseek-v4-flash', 'deepseek-v4-pro', 'qwen3-max'];

const API_KEY = 'sk-e2e-token-plan-0000cdef';
const ACCESS_TOKEN = 'e2e-access-token';
const REFRESH_TOKEN = 'e2e-refresh-token';
const USER = {
  id: 42,
  username: TOKEN_PLAN_USERNAME,
  display_name: 'E2E Token Plan',
  email: 'token-plan@e2e.test',
  group: 'default',
  quota: 6_200_000,
  used_quota: 1_600_000,
  request_count: 24,
};

/** 发一次 JSON。 */
function json(response, status, body, headers = {}) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...headers,
  });
  response.end(JSON.stringify(body));
}

/** 读一次请求体。 */
async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString('utf8');
  if (text.trim() === '') return {};
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

/** 用余额续期一次，把套餐结束时间往后推一个月；rsi 故事靠这个日期变化断言。 */
const RENEW_DAYS = 30;

/** rsi 故事里 agent 买卖的数量。订单名义必须在默认风控上限之内（90 / 99 USDT）。 */
const RSI_QTY = 0.0015;

/** 一条 SSE 数据帧；`[DONE]` 也走同一个出口。 */
function sse(response, payload) {
  response.write(`data: ${typeof payload === 'string' ? payload : JSON.stringify(payload)}\n\n`);
}

/** 一条消息的文本（OpenAI 的 content 可能是字符串或分块数组）。 */
function messageText(message) {
  const content = message?.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .filter((text) => text !== '')
    .join('\n');
}

/** 最后一条 user 消息的文本。 */
function lastUserText(messages) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === 'user') return messageText(messages[index]);
  }
  return '';
}

/** 最后一条 tool 结果的正文。 */
function lastToolText(messages) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === 'tool') return messageText(messages[index]);
  }
  return '';
}

/** 自最后一条 user 消息之后已经发出的工具调用数。 */
function toolCallsSinceLastUser(messages) {
  let count = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role === 'user') break;
    if (message?.role === 'assistant' && Array.isArray(message.tool_calls)) count += message.tool_calls.length;
  }
  return count;
}

/**
 * 从 `executor.actions` 的结果里挑现货执行器的 `order.place` target。
 *
 * 结果的渲染文本可能带 `revision N; ` 前缀与 `完成(...)` 外壳，所以只按
 * target 的 JSON 形状抓；同一会话里还有永续账户，按 executorId 的 `:spot`
 * 后缀挑，不能拿第一条。
 */
function orderTargetOf(text) {
  const targets = [];
  for (const match of text.matchAll(/"target":(\{[^{}]*"kind":"executor"[^{}]*\})/g)) {
    try {
      const target = JSON.parse(match[1]);
      if (typeof target?.executorId === 'string' && typeof target?.accountId === 'string') targets.push(target);
    } catch {
      /* 被截断的 target 跳过，下一段可能还是完整的 */
    }
  }
  return targets.find((target) => target.executorId.endsWith(':spot')) ?? targets[0];
}

/**
 * 一轮里模型要做的下一步。
 *
 * 两条用户消息（买入 / 平仓）各走「读动作 → 提交 → 收尾」；靠历史里的工具
 * 调用数而不是次数计数器决定走到哪一步，重试同一个请求也不会错位。
 */
function chatTurnOf(messages) {
  const user = lastUserText(messages);
  const close = /平仓|close|sell/i.test(user);
  /* 平仓数量由用户消息带过来（故事按当前持仓读出来），重试时不会只卖一半。 */
  const requestedQty = /qty=([0-9]+(?:\.[0-9]+)?)/i.exec(user)?.[1];
  const closeQty = requestedQty === undefined ? RSI_QTY : Number(requestedQty);
  const calls = toolCallsSinceLastUser(messages);
  if (calls === 0) {
    return { tool: { name: 'executor.actions', args: { executorSessionId: 'live' } } };
  }
  if (calls === 1) {
    const target = orderTargetOf(lastToolText(messages));
    if (target === undefined) return { text: '没有找到可下单的实盘执行会话。' };
    return {
      tool: {
        name: 'executor.submit',
        args: {
          executorSessionId: 'live',
          name: 'order.place',
          target,
          args: close
            ? { instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT' }, side: 'sell', type: 'market', qty: closeQty, referencePrice: 66_000 }
            : { instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT' }, side: 'buy', type: 'market', qty: RSI_QTY, referencePrice: 60_000 },
          admission: 'immediate',
          rationale: close ? 'rsi e2e: 平掉 BTC/USDT 仓位' : 'rsi e2e: 买入 BTC/USDT',
        },
      },
    };
  }
  return { text: close ? '已平仓。' : '已买入。' };
}

/** 非流式文字回复：标题生成这类请求没有 `invest_action` 工具。 */
function chatTextResponse(response, model, text) {
  sse(response, {
    id: 'chatcmpl-rsi',
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta: { content: text }, finish_reason: 'stop' }],
  });
  sse(response, '[DONE]');
  response.end();
}


export async function startTokenPlan() {
  const now = Math.floor(Date.now() / 1000);
  /** 用余额续期的次数；每次把套餐结束时间往后推 `RENEW_DAYS`。 */
  let renewed = 0;
  /** 站点是否要求人机验证；e2e 用控制端点切换，验证登录弹窗的降级状态。 */
  let turnstileCheck = false;
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://token-plan.test');
    const method = (request.method ?? 'GET').toUpperCase();
    const authorization = request.headers.authorization ?? '';

    /*
     * 模型推理:宿主把选中的 Token Plan 模型发到 OpenAI Chat Completions。
     *
     * 这条路由只服务 E2E 的 rsi 路径:带 `invest_action` 工具时按买卖两轮脚本
     * 回答工具调用;标题生成这类不带工具的请求回一句普通文字。真实站点在这里
     * 会跑模型,替身只保证「切到 Token Plan 模型之后 agent 仍能下单」这条链路
     * 是通的。
     */
    if (method === 'POST' && url.pathname === '/v1/chat/completions') {
      if (!authorization.startsWith('Bearer sk-')) {
        json(response, 401, { error: { message: 'Unauthorized' } });
        return;
      }
      const body = await readBody(request);
      const model = typeof body.model === 'string' ? body.model : 'deepseek-v4-pro';
      const tools = Array.isArray(body.tools) ? body.tools : [];
      const hasInvest = tools.some((tool) => tool?.function?.name === 'invest_action');
      response.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      if (!hasInvest) {
        chatTextResponse(response, model, 'Token Plan 实盘交易');
        return;
      }
      const turn = chatTurnOf(Array.isArray(body.messages) ? body.messages : []);
      if (turn.tool === undefined) {
        chatTextResponse(response, model, turn.text ?? '完成。');
        return;
      }
      const calls = toolCallsSinceLastUser(body.messages);
      sse(response, {
        id: 'chatcmpl-rsi',
        object: 'chat.completion.chunk',
        created: Math.floor(Date.now() / 1000),
        model,
        choices: [{
          index: 0,
          delta: {
            tool_calls: [{
              index: 0,
              id: `call_rsi_${String(calls + 1)}_${Date.now().toString(36)}`,
              type: 'function',
              function: {
                name: 'invest_action',
                arguments: JSON.stringify({ name: turn.tool.name, args: turn.tool.args }),
              },
            }],
          },
          finish_reason: 'tool_calls',
        }],
      });
      sse(response, '[DONE]');
      response.end();
      return;
    }

    if (method === 'POST' && url.pathname === '/__mock/turnstile') {
      const body = await readBody(request);
      turnstileCheck = body.enabled === true;
      json(response, 200, { ok: true, enabled: turnstileCheck });
      return;
    }

    if (method === 'GET' && url.pathname === '/turnstile.html') {
      const redirect = url.searchParams.get('redirect') ?? '';
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      response.end(`<!doctype html><html><head><meta charset="utf-8"><title>人机验证</title></head><body>
<script>
  var target = ${JSON.stringify(redirect)};
  if (target) location.replace(target + (target.indexOf('?') >= 0 ? '&' : '?') + 'turnstile=mock-token');
</script></body></html>`);
      return;
    }

    if (method === 'GET' && url.pathname === '/api/status') {
      json(response, 200, {
        success: true,
        data: {
          version: 'v0.0.0-e2e',
          quota_per_unit: 500_000,
          quota_display_type: 'USD',
          custom_currency_symbol: '$',
          server_address: `http://${request.headers.host ?? '127.0.0.1'}`,
          register_enabled: true,
          password_login_enabled: true,
          password_register_enabled: true,
          password_login_encryption_enabled: false,
          turnstile_check: turnstileCheck,
          email_verification: false,
          github_oauth: false,
        },
      });
      return;
    }

    if (method === 'POST' && (url.pathname === '/api/user/login' || url.pathname === '/api/user/register')) {
      const body = await readBody(request);
      if (turnstileCheck && url.searchParams.get('turnstile') !== 'mock-token') {
        json(response, 200, { success: false, message: 'Turnstile verification failed, please refresh and try again!' });
        return;
      }
      if (typeof body.username !== 'string' || body.username.trim() === ''
        || typeof body.password !== 'string' || body.password === '') {
        json(response, 200, { success: false, message: 'Invalid parameters' });
        return;
      }
      if (body.username !== TOKEN_PLAN_USERNAME || body.password !== TOKEN_PLAN_PASSWORD) {
        json(response, 200, { success: false, message: 'Username or password is incorrect' });
        return;
      }
      json(response, 200, {
        success: true,
        data: {
          access_token: ACCESS_TOKEN,
          access_expires_at: Math.floor(Date.now() / 1000) + 3_600,
          user: USER,
          session: { sid: 'e2e-session' },
        },
      }, { 'set-cookie': `new_api_refresh=${REFRESH_TOKEN}; Path=/api/user/auth; HttpOnly` });
      return;
    }

    /*
     * 续期只认 refresh cookie，不带 Bearer。
     *
     * 这条要排在下面的 Bearer 门之前：替身跑久了 access token 会过期，宿主拿
     * cookie 来续期；若被 Bearer 门挡成 401，宿主会清掉整条登录态（表现为登录
     * 对话框点了没反应，状态里 error.code = auth）。
     */
    if (method === 'POST' && url.pathname === '/api/user/auth/refresh') {
      const cookie = request.headers.cookie ?? '';
      if (!cookie.includes(`new_api_refresh=${REFRESH_TOKEN}`)) {
        json(response, 401, { success: false, message: 'Unauthorized' });
        return;
      }
      json(response, 200, {
        success: true,
        data: {
          access_token: ACCESS_TOKEN,
          access_expires_at: Math.floor(Date.now() / 1000) + 3_600,
          user: USER,
          session: { sid: 'e2e-session' },
        },
      }, { 'set-cookie': `new_api_refresh=${REFRESH_TOKEN}; Path=/api/user/auth; HttpOnly` });
      return;
    }

    if (!authorization.startsWith('Bearer ') || authorization.slice('Bearer '.length) !== ACCESS_TOKEN) {
      json(response, 401, { success: false, message: 'Unauthorized' });
      return;
    }

    if (method === 'GET' && url.pathname === '/api/user/self') {
      json(response, 200, { success: true, data: USER });
      return;
    }

    if (method === 'GET' && url.pathname === '/api/subscription/self') {
      json(response, 200, {
        success: true,
        data: {
          subscriptions: [{
            subscription: {
              plan_id: 2,
              status: 'active',
              amount_total: 2_600_000,
              amount_used: 1_600_000,
              start_time: now - 86_400,
              end_time: now + (30 + renewed * RENEW_DAYS) * 86_400,
            },
          }],
        },
      });
      return;
    }

    if (method === 'POST' && url.pathname === '/api/subscription/balance/pay') {
      const body = await readBody(request);
      const planId = Number(body.plan_id);
      if (planId !== 2) {
        json(response, 200, { success: false, message: 'plan not found' });
        return;
      }
      renewed += 1;
      json(response, 200, { success: true, data: {} });
      return;
    }

    if (method === 'GET' && url.pathname === '/api/subscription/plans') {
      json(response, 200, {
        success: true,
        data: [{
          plan: {
            id: 2,
            title: 'Pro',
            price_amount: 8,
            currency: 'USD',
            total_amount: 2_600_000,
            allow_balance_pay: true,
            duration_unit: 'month',
            duration_value: 1,
          },
        }],
      });
      return;
    }

    if (method === 'GET' && url.pathname === '/api/user/models') {
      json(response, 200, { success: true, data: TOKEN_PLAN_MODELS });
      return;
    }

    if (method === 'GET' && url.pathname === '/api/token/') {
      json(response, 200, {
        success: true,
        data: {
          items: [{
            id: 7,
            name: 'DSH Token Plan',
            status: 1,
            expired_time: -1,
            created_time: 1,
          }],
        },
      });
      return;
    }

    if (method === 'POST' && url.pathname === '/api/token/7/key') {
      json(response, 200, { success: true, data: { key: API_KEY.slice(3) } });
      return;
    }

    if (method === 'POST' && (url.pathname === '/api/user/auth/logout' || url.pathname === '/api/user/auth/refresh')) {
      json(response, 200, { success: true, data: {} });
      return;
    }

    json(response, 404, { success: false, message: 'not found' });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('mock token plan 没有拿到端口');

  return {
    url: `http://127.0.0.1:${address.port}`,
    async close() {
      await new Promise((resolve) => { server.close(() => resolve()); });
    },
  };
}
