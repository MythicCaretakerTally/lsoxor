/**
 * 用深交所官方月历生成 `src/host/holidays.json` 的一年。
 *
 * 为什么要有这个脚本：休市日是**每年公布一次**的官方清单，手写进代码的失败方式
 * 是静默的 —— 漏一天，图就会开在一个没有数据的交易日上，而界面只说「没有数据」。
 *
 *   node scripts/update-holidays.mjs 2027
 *
 * 判据是深交所的 `jybz`：`1` 开市、`0` 休市。只收**周一到周五**里的休市日
 * （周末由核心的 `openWindows` 默认跳过，重复列进去只会让清单变脏）。
 */
import { readFile, writeFile } from 'node:fs/promises';

const ENDPOINT = 'https://www.szse.cn/api/report/exchange/onepersistenthour/monthList';

/**
 * 一个月的接口响应 → 该月的休市日。
 * @param {unknown} payload - `monthList` 的响应体。
 * @param {number} year - 年。
 * @param {number} month - 月（1–12）。
 * @returns {string[]} `YYYY-MM-DD`，升序。
 */
export function closedDaysOf(payload, year, month) {
  const data = payload?.data;
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error(`${year}-${month} 的月历为空；未发布或结构已变`);
  }
  const prefix = `${year}-${String(month).padStart(2, '0')}`;
  const days = [];
  for (const row of data) {
    const day = typeof row?.jyrq === 'string' ? row.jyrq : '';
    const open = String(row?.jybz) === '1';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !day.startsWith(prefix)) {
      throw new Error(`${year}-${month} 的月历里有认不出的日期: ${JSON.stringify(row?.jyrq)}`);
    }
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    if (open || weekday === 0 || weekday === 6) continue;
    days.push(day);
  }
  return days.sort();
}

/**
 * 取一整年前 12 个月的休市日。
 * @param {number} year - 年。
 * @param {(url: string) => Promise<unknown>} [fetchJson] - 注入用（测试）。
 * @returns {Promise<string[]>}
 */
export async function holidaysOfYear(year, fetchJson = defaultFetchJson) {
  const all = [];
  for (let month = 1; month <= 12; month += 1) {
    const payload = await fetchJson(`${ENDPOINT}?month=${year}-${month}`);
    all.push(...closedDaysOf(payload, year, month));
  }
  return all;
}

/** 缺省出站：官方站点要求普通 UA。 */
async function defaultFetchJson(url) {
  const response = await fetch(url, {
    headers: { 'user-agent': 'dsh-invest-provider-tencent-finance/0.2 (+https://github.com/LinXueyuanStdio/dsh-invest)' },
  });
  if (!response.ok) throw new Error(`${url} 返回 HTTP ${response.status}`);
  return response.json();
}

/** 命令行入口。 */
async function main() {
  const year = Number.parseInt(process.argv[2] ?? '', 10);
  const now = new Date();
  if (!Number.isInteger(year) || year < 2000 || year > now.getFullYear() + 2) {
    console.error('用法: node scripts/update-holidays.mjs <年份，例如 2027>');
    process.exitCode = 1;
    return;
  }
  const days = await holidaysOfYear(year);
  const file = new URL('../src/host/holidays.json', import.meta.url);
  const current = JSON.parse(await readFile(file, 'utf8'));
  current[String(year)] = days;
  const sorted = Object.fromEntries(Object.keys(current).sort().map((key) => [key, [...current[key]].sort()]));
  await writeFile(file, `${JSON.stringify(sorted, null, 2)}\n`);
  console.log(`${year}: ${days.length} 个休市日已写入 src/host/holidays.json`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
