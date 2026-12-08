/**
 * 本地东财替身：只换 `600519` 的当天分时，其余请求原样转发真实上游。
 *
 * 东财的 `push2his` 按 IP 封（文档里记了「探测 6 次后被断连」），CI 与开发机都可能
 * 拿不到，而详情页「分时」tab 的故事需要一个确定的响应。只伪造 `secid=1.600519`
 * 一条：其它 `trends2`（行情页四个指数）与 `kline` 照常打真实上游，所以同一个
 * 进程里别的东财故事不受影响。
 *
 * 数据是**分段折线 + 小抖动**的走势（不是一条直线）：开盘小高开、上午回落、午后拉起、
 * 尾盘回吐一点收在 1518.00，配分钟量柱。均价取累计均值 —— 与真实分时的黄线同源。
 *
 * @module e2e/fixtures/mock-eastmoney
 */

import { createServer } from 'node:http';

/** 真实上游；非 trends2-600519 的请求都转给它。 */
const UPSTREAM = 'https://push2his.eastmoney.com';

/** 只伪造这一只。 */
const SECID = '1.600519';

/** 昨收。 */
const PREV_CLOSE = 1475.6;

/** 全天 240 分钟（A 股：09:31–11:30 + 13:01–15:00）。 */
const POINTS = 240;

/** 百分位取整，避免浮点尾巴进 JSON。 */
function round(value) {
  return Math.round(value * 100) / 100;
}

/** 走势锚点：分钟序号 → 价格。上午冲高回落，午后拉升，尾盘略回吐。 */
const ANCHORS = [
  [0, 1476.0], [20, 1468.5], [45, 1471.2], [70, 1462.8], [95, 1470.5],
  [120, 1479.0], [150, 1492.0], [180, 1512.5], [205, 1523.0], [225, 1512.0], [239, 1518.0],
];

/**
 * 第 i 分钟的锚点插值 + 抖动。
 * @param index - 分钟序号。
 * @returns 价格。
 */
function priceAt(index) {
  let left = ANCHORS[0];
  let right = ANCHORS[ANCHORS.length - 1];
  for (let i = 1; i < ANCHORS.length; i += 1) {
    if (ANCHORS[i][0] >= index) {
      left = ANCHORS[i - 1];
      right = ANCHORS[i];
      break;
    }
  }
  const span = right[0] - left[0] || 1;
  const ratio = (index - left[0]) / span;
  const base = left[1] + (right[1] - left[1]) * ratio;
  // 抖动只影响形状，幅度 0.6 元，不会改变锚点处的收位。
  return base + Math.sin(index / 3.1) * 0.45 + Math.sin(index / 11.7) * 0.3;
}

/** 每分钟价格（已取整）。 */
const PRICES = Array.from({ length: POINTS }, (_, index) => round(priceAt(index)));

/** 累计均值到第 i 分钟。 */
function averageAt(index) {
  let sum = 0;
  for (let i = 0; i <= index; i += 1) sum += PRICES[i];
  return round(sum / (index + 1));
}

/** 分钟量：开盘与收盘放量，其余按正弦起伏。 */
function volumeAt(index) {
  const edge = index < 8 || index > POINTS - 9 ? 2.2 : 1;
  return Math.round((320 + 780 * Math.abs(Math.sin(index / 7.3))) * edge);
}

/** 第 i 分钟的时间戳（北京时间）。 */
function stampOf(index) {
  const morning = index < 120;
  const minutes = morning ? 9 * 60 + 31 + index : 13 * 60 + 1 + (index - 120);
  const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
  const mm = String(minutes % 60).padStart(2, '0');
  return `2026-11-27 ${hh}:${mm}`;
}

/**
 * 一行 `trends2`：时间, 开, 收, 高, 低, 量, 额, 均价。
 * @param index - 第几分钟（0 起）。
 * @returns 逗号分隔的一行。
 */
function rowOf(index) {
  const price = PRICES[index];
  const open = index === 0 ? price : PRICES[index - 1];
  const high = round(Math.max(open, price) + 0.35);
  const low = round(Math.min(open, price) - 0.35);
  const volume = volumeAt(index);
  return [
    stampOf(index),
    open.toFixed(2), price.toFixed(2), high.toFixed(2), low.toFixed(2),
    String(volume), round(price * volume).toFixed(2), averageAt(index).toFixed(2),
  ].join(',');
}

/** 一份完整的 `trends2` 响应。 */
function trendBody() {
  return JSON.stringify({
    rc: 0,
    rt: 6,
    svr: 177618784,
    data: {
      preClose: PREV_CLOSE,
      trends: Array.from({ length: POINTS }, (_, index) => rowOf(index)),
    },
  });
}

/**
 * 故事断言用的固定值：与上面生成的响应是同一份数据。
 *
 * 导出而不是在 spec 里重新算一遍，两边就不会各写一套公式。
 */
export const TREND_FIXTURE = {
  points: POINTS,
  previousClose: PREV_CLOSE,
  firstPrice: PRICES[0],
  lastPrice: PRICES[POINTS - 1],
  lastAverage: averageAt(POINTS - 1),
  firstTime: stampOf(0),
  lastTime: stampOf(POINTS - 1),
};

/**
 * 把请求原样转发给真实上游。
 * @param request - 进来的请求。
 * @param response - 出去的响应。
 */
async function forward(request, response) {
  try {
    const upstream = await fetch(`${UPSTREAM}${request.url ?? '/'}`, {
      method: request.method,
      headers: { 'user-agent': 'dsh-invest-e2e', referer: 'https://quote.eastmoney.com/' },
    });
    const text = await upstream.text();
    response.writeHead(upstream.status, { 'content-type': 'application/json' });
    response.end(text);
  } catch (error) {
    response.writeHead(502, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ rc: 1, data: null, msg: String(error) }));
  }
}

/**
 * 起一个替身。
 * @returns `{url, close}`；端口由系统分配。
 */
export async function startMockEastmoney() {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const isTrends = url.pathname === '/api/qt/stock/trends2/get' && url.searchParams.get('secid') === SECID;
    if (!isTrends) {
      void forward(request, response);
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(trendBody());
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('mock eastmoney: no port');
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve) => { server.close(resolve); }),
  };
}
