/**
 * 本地 Tushare 替身：只服务 e2e 的 `index_dailybasic`，其余接口回空表。
 *
 * token 不是 `e2e` 的请求原样转发真实上游，所以 providers 套件的真实故事不受影响。
 *
 * @module e2e/fixtures/mock-tushare
 */

import { createServer } from 'node:http';

const FIELDS = ['ts_code', 'trade_date', 'pe_ttm', 'pb', 'ps_ttm', 'dv_ttm', 'total_mv'];
const ROWS = {
  '000300.SH': ['000300.SH', '20260102', 12.3, 1.2, 2.3, 2.1, 12_345_678],
  '000016.SH': ['000016.SH', '20260102', 10.1, 1.1, 2.0, 2.8, 9_876_543],
  '000905.SH': ['000905.SH', '20260102', 24.5, 2.4, 3.1, 1.2, 7_654_321],
};

/**
 * 把非 e2e token 的请求转发真实上游。
 * @param chunks - 原始 body 分片。
 * @param response - 本地响应。
 */
async function forward(chunks, response) {
  try {
    const upstream = await fetch('https://api.tushare.pro', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: Buffer.concat(chunks),
    });
    const text = await upstream.text();
    response.writeHead(upstream.status, { 'content-type': 'application/json' });
    response.end(text);
  } catch (error) {
    response.writeHead(502, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ code: 1, msg: String(error), data: null }));
  }
}

/**
 * 起一个替身。
 * @returns `{url, close}`；端口由系统分配。
 */
export async function startMockTushare() {
  const server = createServer((request, response) => {
    if (request.method !== 'POST') {
      response.writeHead(405).end();
      return;
    }
    const chunks = [];
    request.on('data', (chunk) => { chunks.push(chunk); });
    request.on('end', () => {
      let body = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        response.writeHead(400, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ code: 1, msg: 'bad json', data: null }));
        return;
      }
      const api = String(body.api_name ?? '');
      const index = String(body.params?.ts_code ?? '');
      const token = String(body.token ?? '');
      if (token !== 'e2e') {
        forward(chunks, response);
        return;
      }
      const row = api === 'index_dailybasic' ? ROWS[index] : undefined;
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({
        code: 0,
        msg: '',
        data: { fields: row === undefined ? [] : FIELDS, items: row === undefined ? [] : [row] },
      }));
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('mock tushare: no port');
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve) => { server.close(() => resolve()); }),
  };
}
