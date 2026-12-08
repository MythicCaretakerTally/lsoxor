// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * dataset 的样例：一份命名、参数化的 JSON 读取。
 *
 * 接线：`ctx.effect(() => ctx.invest.provideDataset(hotListDataset()), 'acme:dataset')`。
 * 首页卡片要用它时，卡片元数据里写 `dataset: { id: '__slug__:hot-list' }`；
 * 行情页的固定槽位不要用 dataset，用 scene（见 `scene-binding.ts`）。
 *
 * 三条最容易写错的：
 * 参数是身份的一部分（换参数 = 另一次上游读取）；载荷要可序列化且 ≤ 512 KiB；
 * 参数名用用户会写的词（`ticker` / `date` / `limit`），不要用上游字段名。
 */
import type { DatasetProvider, DatasetReadContext } from 'dsh-invest';

/** TODO: 换成本包的包名（`/provider-status` 按它归属）。 */
const PLUGIN = 'dsh-invest-provider-__slug__';

/** 上游一行 → 载荷行；形状由你自己定，前端按它渲染。 */
interface HotRow {
  readonly ticker: string;
  readonly name: string;
  readonly changePct: number;
}

function rowsOf(body: unknown): HotRow[] {
  const list = Array.isArray((body as { rows?: unknown }).rows) ? (body as { rows: unknown[] }).rows : [];
  return list.flatMap((raw) => {
    if (typeof raw !== 'object' || raw === null) return [];
    const row = raw as Record<string, unknown>;
    const ticker = row['code'];
    const name = row['name'];
    const changePct = row['pct'];
    if (typeof ticker !== 'string' || typeof name !== 'string' || typeof changePct !== 'number') return [];
    return [{ ticker, name, changePct }];
  });
}

/** 热度榜 dataset。 */
export function hotListDataset(): DatasetProvider {
  return {
    id: '__slug__:hot-list',
    plugin: PLUGIN,
    title: { zh: '__display_zh__ 热度榜', en: '__display_en__ hot list' },
    description: { zh: '按成交额排序', en: 'Ranked by turnover' },
    // 只进目录、给 agent/调用方看；核心不解释参数语义。
    params: {
      market: { type: 'string', description: 'cn | hk | us' },
      limit: { type: 'number', description: '行数，缺省 20' },
    },
    async read(ctx: DatasetReadContext): Promise<unknown> {
      const market = typeof ctx.params['market'] === 'string' ? ctx.params['market'] : 'cn';
      const limit = typeof ctx.params['limit'] === 'number' ? ctx.params['limit'] : 20;
      // 控制字符与换行不要拼进 URL。
      if (!/^[a-z]{2}$/.test(market)) throw Object.assign(new Error('bad market'), { code: 'bad-args' });

      // TODO: 换成真实端点。代理、UA、超时与重定向归核心的 EgressPort。
      const url = `https://api.example.com/hot?market=${market}&limit=${String(limit)}`;
      const { status, body } = await ctx.port.fetchJson(url);
      if (status === 429) throw Object.assign(new Error('rate limited'), { code: 'rate-limited' });
      if (status !== 200) throw Object.assign(new Error(`HTTP ${status}`), { code: 'upstream-error' });

      const rows = rowsOf(body);
      // 空数组是合法结果（今天没有数据），不要抛。
      return { market, rows };
    },
    classifyError(error: unknown) {
      const message = String(error);
      if (/rate limited/.test(message)) return 'rate-limited';
      // 401/403 通常是 Key 没配：给 unconfigured，界面据此提示而不是一直重试。
      if (/HTTP 40[13]/.test(message)) return 'unconfigured';
      return 'upstream-error';
    },
  };
}
