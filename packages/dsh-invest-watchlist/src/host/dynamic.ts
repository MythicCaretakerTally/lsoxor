// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 动态分组：自然语言问句 → 只读 SQL → 自选写入。
 *
 * 模型**把问句翻译成一条对 `screen_instrument` 的
 * 只读 SELECT**。宿主校验并执行这条 SQL，把结果落成 group 的 items；生成的 SQL
 * 与问句、刷新路径一起保存。模型在生成 SQL 时一并决定后续刷新只重跑 SQL，还是
 * 每次按问句重新生成。
 *
 * 数据源选择这一步已经删掉：SQL 的空间就是整个 catalog，市场范围由问句与 SQL
 * 自己表达。
 *
 * @module dsh-invest-watchlist/host/dynamic
 */

import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WEB_PROMPT, WEB_TOOL_SCHEMAS, runWebTool, type WebLike } from './web-tools.ts';
import type {
  WatchlistDocument,
  WatchlistDynamicGroup,
  WatchlistGroup,
  WatchlistHostService,
  WatchlistItem,
  WatchlistScope,
} from 'dsh-invest/client/service';

/** 路由前缀（与核心 `/dsh-invest` 分开，插件可独立卸载）。 */
export const DYNAMIC_PREFIX = '/dsh-invest-watchlist';

/** 请求体上限。 */
export const DYNAMIC_BODY_LIMIT = 1024 * 1024;

/** 一条 SQL 最多落多少条自选。 */
export const DYNAMIC_SELECTION_LIMIT = 60;
/** 宿主执行 SQL 的行数上限（与 catalog 的护栏一致）。 */
export const SCREEN_MAX_ROWS = 2_000;
/** 回给模型的运行结果最多取多少行（全量行数仍由 rowCount 说明）。 */
export const RESULT_SAMPLE_ROWS = 50;
/** 超过这个行数就把完整结果落成 CSV，模型只拿样本与文件路径。 */
export const RESULT_CSV_ROWS = 50;

/** 一次运行的对外结果：行数、是否截断、CSV 路径。 */
export interface DynamicOutcome {
  readonly rowCount: number;
  readonly truncated: boolean;
  readonly csvPath?: string;
}

/** 模型信息。 */
export interface DynamicModelInfo {
  readonly provider: string;
  readonly id: string;
  readonly name: string;
}

/** catalog 的一个 slot；只用于给模型的市场清单，不参与选源。 */
export interface CatalogSlotLike {
  readonly id: string;
  readonly venue: string;
  readonly market: string;
  readonly title: { readonly zh: string; readonly en: string };
  readonly assetClass?: string;
  readonly rows: number;
  readonly state?: string;
  readonly stale?: boolean;
}

/** text2sql 查询返回的一行；与 core `CatalogScreenRow` 同形。 */
export interface CatalogScreenRowLike {
  readonly venue: string;
  readonly ticker: string;
  readonly market: string;
  readonly name?: string;
  readonly base?: string;
  readonly quote?: string;
  readonly assetClass?: string;
  readonly type?: string;
  readonly status?: string;
  readonly price?: number;
  readonly changePct?: number;
  readonly turnover?: number;
  readonly volume?: number;
  readonly marketCap?: number;
  readonly floatMarketCap?: number;
}

/** 目录读面：只读 SQL 与市场清单。 */
export interface CatalogLike {
  slots(): readonly CatalogSlotLike[];
  screen(sql: string, limit: number): { readonly rows: readonly CatalogScreenRowLike[]; readonly truncated: boolean };
}

/** 创建/运行请求。 */
export interface DynamicRunInput {
  readonly name?: string;
  readonly prompt: string;
  readonly provider: string;
  readonly model: string;
  readonly groupId?: string;
}

/** 刷新请求：只有 groupId 是必需的，其余字段用来覆盖已存的定义。 */
export interface DynamicRefreshInput {
  readonly groupId: string;
  readonly name?: string;
  readonly prompt?: string;
  readonly provider?: string;
  readonly model?: string;
}

/** 一次刷新的选项。 */
export interface DynamicRunOptions {
  readonly persistResult?: boolean;
  /** 缺省按「问句/模型是否变化」推断：没变就是刷新，变了就是重新生成。 */
  readonly mode?: 'generate' | 'refresh';
}

/** host 半依赖。 */
export interface DynamicHostDeps {
  readonly service: WatchlistHostService;
  readonly llm?: LlmLike;
  readonly sessions?: SessionsLike;
  readonly defaultModel?: { readonly provider: string; readonly model: string };
  /** 标的目录读面；目录服务晚于 `investMarket` 就绪，所以是 getter。 */
  readonly catalog?: () => CatalogLike | undefined;
  /** harness 的 web 服务；缺席时模型不配备 web 工具。 */
  readonly web?: WebLike;
  readonly warn?: (message: string) => void;
}

/** llm 服务的最小切面（结构类型，不依赖宿主包）。 */
export interface LlmLike {
  listProviders(): Array<{ id: string; name: string }>;
  listModels(provider: string): Promise<Array<{ provider?: string; id: string; name: string }>>;
  stream(options: Record<string, unknown>): AsyncIterable<Record<string, unknown>>;
}

/** sessions 服务的最小切面。 */
export interface SessionsLike {
  get(id: string): { header?: { cwd?: unknown } } | undefined;
}

/** 请求面。 */
export interface DynamicRequestLike {
  readonly url?: string;
  readonly method?: string;
  readonly headers?: Record<string, string | string[] | undefined>;
  readonly socket?: { readonly remoteAddress?: string };
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  destroy?(): void;
}

/** 响应面。 */
export interface DynamicResponseLike {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

/** 作用域解析失败。 */
export class DynamicScopeError extends Error {}

/** 只允许本机。 */
export function isLoopback(req: DynamicRequestLike): boolean {
  const address = req.socket?.remoteAddress ?? '';
  return address === '127.0.0.1' || address === '::1'
    || address === '::ffff:127.0.0.1' || address === '::ffff:7f00:1';
}

/** 发 JSON。 */
function send(res: DynamicResponseLike, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

/** 读 body（带硬上限）。 */
async function readBody(req: DynamicRequestLike): Promise<string | undefined> {
  if (typeof req.on !== 'function') return undefined;
  const on = req.on.bind(req);
  return new Promise((resolve) => {
    let size = 0;
    let done = false;
    const chunks: Uint8Array[] = [];
    const finish = (value: string | undefined): void => {
      if (done) return;
      done = true;
      resolve(value);
    };
    on('data', (chunk: unknown) => {
      const bytes = chunk instanceof Uint8Array
        ? chunk
        : new TextEncoder().encode(typeof chunk === 'string' ? chunk : String(chunk));
      size += bytes.byteLength;
      if (size > DYNAMIC_BODY_LIMIT) { finish(undefined); return; }
      chunks.push(bytes);
    });
    on('end', () => {
      const merged = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
      finish(new TextDecoder().decode(merged));
    });
    on('error', () => finish(undefined));
    on('aborted', () => finish(undefined));
  });
}

/** 从 header 取第一个值。 */
function headerOf(req: DynamicRequestLike, name: string): string | undefined {
  const raw = req.headers?.[name];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** 由 session 解析 scope；`?scope=global` 走全局。 */
export function scopeFor(req: DynamicRequestLike, sessions: SessionsLike | undefined): WatchlistScope {
  const url = new URL(req.url ?? '/', 'http://dsh-invest.local');
  if (url.searchParams.get('scope') === 'global') return { kind: 'global' };
  const sessionId = headerOf(req, 'x-dsh-invest-session');
  if (sessionId === undefined) throw new DynamicScopeError('缺少 x-dsh-invest-session');
  const session = sessions?.get(sessionId);
  const cwd = session?.header?.cwd;
  if (typeof cwd !== 'string' || cwd.trim() === '') throw new DynamicScopeError('会话没有工作区 cwd');
  return { kind: 'workspace', workspace: cwd };
}

/** 校验动态 group 输入。 */
function normalizeInput(raw: unknown): { input: DynamicRunInput } | { error: string } {
  if (typeof raw !== 'object' || raw === null) return { error: '请求体必须是对象' };
  const body = raw as Record<string, unknown>;
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (prompt === '' || prompt.length > 4_000) return { error: 'prompt 不能为空且不超过 4000 字符' };
  const provider = typeof body.provider === 'string' ? body.provider.trim() : '';
  const model = typeof body.model === 'string' ? body.model.trim() : '';
  if (provider === '' || model === '') return { error: 'provider/model 不能为空' };
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const groupId = typeof body.groupId === 'string' ? body.groupId.trim() : undefined;
  return {
    input: {
      ...(name === '' ? {} : { name }),
      prompt,
      provider,
      model,
      ...(groupId === undefined || groupId === '' ? {} : { groupId }),
    },
  };
}

/** 校验刷新请求；只有 groupId 必需，prompt/provider/model 可用来覆盖已存定义。 */
function normalizeRefreshInput(raw: unknown): { input: DynamicRefreshInput } | { error: string } {
  if (typeof raw !== 'object' || raw === null) return { error: '请求体必须是对象' };
  const body = raw as Record<string, unknown>;
  const groupId = typeof body.groupId === 'string' ? body.groupId.trim() : '';
  if (groupId === '') return { error: 'groupId 不能为空' };
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const promptRaw = body.prompt;
  if (promptRaw !== undefined && typeof promptRaw !== 'string') return { error: 'prompt 必须是字符串' };
  const prompt = typeof promptRaw === 'string' ? promptRaw.trim() : '';
  if (promptRaw !== undefined && (prompt === '' || prompt.length > 4_000)) {
    return { error: 'prompt 不能为空且不超过 4000 字符' };
  }
  const providerRaw = body.provider;
  const modelRaw = body.model;
  if (providerRaw !== undefined && typeof providerRaw !== 'string') return { error: 'provider 必须是字符串' };
  if (modelRaw !== undefined && typeof modelRaw !== 'string') return { error: 'model 必须是字符串' };
  const provider = typeof providerRaw === 'string' ? providerRaw.trim() : undefined;
  const model = typeof modelRaw === 'string' ? modelRaw.trim() : undefined;
  if ((provider === undefined) !== (model === undefined)) return { error: 'provider 与 model 要一起给' };
  if (provider === '' || model === '') return { error: 'provider/model 不能为空' };
  return {
    input: {
      groupId,
      ...(name === '' ? {} : { name }),
      ...(prompt === '' ? {} : { prompt }),
      ...(provider === undefined ? {} : { provider }),
      ...(model === undefined ? {} : { model }),
    },
  };
}

/** 一条被选中的标的：SQL 结果里的结构化投影。 */
export interface DynamicSelection {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
  readonly name?: string;
}

/** 替换 group 的 items（只动这个 group）。 */
export function replaceGroupItems(
  document: WatchlistDocument,
  groupId: string,
  selections: readonly DynamicSelection[],
  now: number,
): WatchlistItem[] {
  const kept = document.items.filter((item) => item.groupId !== groupId);
  const added: WatchlistItem[] = selections.map((selection, index) => ({
    id: `m-dyn-${now.toString(36)}-${index}`,
    venue: selection.venue,
    ticker: selection.ticker,
    ...(selection.market === undefined || selection.market === '' ? {} : { market: selection.market }),
    ...(selection.name === undefined || selection.name.trim() === '' ? {} : { name: selection.name.trim() }),
    groupId,
    order: index,
    addedAt: now,
    origin: 'dynamic',
  }));
  return [...kept, ...added];
}

/** 生成动态 group。 */
export function dynamicGroup(
  id: string,
  name: string,
  order: number,
  input: DynamicRunInput,
  patch: Partial<WatchlistDynamicGroup> = {},
): WatchlistGroup {
  return {
    id,
    name,
    parentId: null,
    order,
    color: 'accent',
    dynamic: {
      prompt: input.prompt,
      provider: input.provider,
      model: input.model,
      ...patch,
    },
  };
}

/** 生成稳定 group id。 */
export function dynamicGroupId(now: number): string {
  return `g-dyn-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/** 模型目录缓存。 */
let modelCache: { at: number; models: DynamicModelInfo[] } | undefined;

/** 列模型。 */
export async function listModels(llm: LlmLike | undefined): Promise<DynamicModelInfo[]> {
  if (llm === undefined) return [];
  if (modelCache !== undefined && Date.now() - modelCache.at < 60_000) return modelCache.models;
  const providers = llm.listProviders();
  const models: DynamicModelInfo[] = [];
  for (const provider of providers) {
    try {
      const list = await llm.listModels(provider.id);
      for (const model of list) {
        models.push({
          provider: model.provider ?? provider.id,
          id: model.id,
          name: model.name,
        });
      }
    } catch {
      /* 某个 provider 没配好：继续列其它模型 */
    }
  }
  if (models.length > 0) modelCache = { at: Date.now(), models };
  return models;
}

/** 一次模型回复的纯文本。 */
async function chatText(llm: LlmLike, input: DynamicRunInput, system: string, user: string): Promise<string> {
  let text = '';
  for await (const chunk of llm.stream({
    provider: input.provider,
    model: input.model,
    system,
    messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
    temperature: 0.2,
    maxTokens: 1_600,
  })) {
    if (chunk['type'] === 'text-delta' && typeof chunk['text'] === 'string') text += chunk['text'];
    if (chunk['type'] === 'finish') {
      const reason = chunk['reason'] as { kind?: string; failure?: { message?: string } } | undefined;
      if (reason?.kind === 'error' || reason?.kind === 'aborted') {
        throw new Error(reason.failure?.message ?? `模型结束:${reason.kind}`);
      }
    }
  }
  return text;
}

/** 给模型的市场清单；只用来把「A 股/ETF/币安」映射到 venue/market。 */
function marketSummary(catalog: CatalogLike): string {
  const slots = [...catalog.slots()].sort((left, right) => right.rows - left.rows || left.id.localeCompare(right.id));
  if (slots.length === 0) return '（目录里还没有 slot）';
  const lines = slots.slice(0, 200).map((slot) =>
    `${slot.venue} | ${slot.market} | ${slot.assetClass ?? '?'} | ${slot.rows} | ${slot.state ?? '?'}${slot.stale === true ? ' stale' : ''} | ${slot.title.zh}`);
  if (slots.length > lines.length) {
    lines.push(`（另有 ${String(slots.length - lines.length)} 个 slot 未列出）`);
  }
  return lines.join('\n');
}

/** text2sql 的系统提示。 */
const SYSTEM_PROMPT = [
  'You translate a natural-language watchlist screen into ONE read-only SQLite SELECT.',
  'Return strictly JSON: {"name":"short group name","sql":"SELECT ...","refresh":"sql|prompt","reason":"short rationale"}.',
  'The only table is screen_instrument with columns:',
  'venue TEXT, market TEXT, ticker TEXT, name TEXT, base TEXT, quote TEXT, asset_class TEXT, type TEXT, status TEXT, price REAL, change_pct REAL (percent), turnover REAL, volume REAL, market_cap REAL, float_market_cap REAL, as_of INTEGER (epoch ms).',
  'Rules:',
  '- One SELECT statement. No writes, PRAGMA, ATTACH, comments, CTE/WITH or parameters. Reference only screen_instrument.',
  '- The result must include venue and ticker columns; SELECT * is preferred.',
  '- status is trading, halted, delisted, unknown, or NULL (many A-share snapshots have NULL). To exclude delisted rows write (status IS NULL OR status <> \'delisted\'); a bare status <> \'delisted\' silently drops every NULL row.',
  '- Example A-share top-N: SELECT * FROM screen_instrument WHERE venue = \'tencent\' AND asset_class = \'equity\' AND (status IS NULL OR status <> \'delisted\') ORDER BY turnover DESC LIMIT 20.',
  '- price, change_pct, turnover, volume and market_cap may be NULL: the catalog only carries what the provider published. SQL comparisons exclude NULLs automatically; do not invent values, and do not add IS NOT NULL unless it clarifies the screen.',
  '- The table is the current snapshot; as_of is when it was fetched. There is no price history.',
  '- The host executes with LIMIT 2000 and stores at most 60 instruments. For top-N use ORDER BY and LIMIT N in SQL.',
  '- asset_class values: equity, etf, fund, index, bond, convertible, future, option, fx, crypto, macro, prediction.',
  '- Use LIKE on ticker/name/base for symbol keywords (tickers are upper-case).',
  '- Data health: prefer active slots with rows > 0. Avoid failed/stale/0-row slots when an active alternative exists. If the market you need has no active rows, return a query that yields 0 rows and explain in reason.',
  '- For a single market pick one venue/market slot; do not UNION other venues to fill that market. If the user explicitly asks for multiple markets in one screen (e.g. A股和港股各 10), use UNION ALL with one subquery per slot, each with its own LIMIT; if one slot is empty, return the available part and explain.',
  '- Rank only on a column that is populated for the chosen slot. If the result sample would have NULL in the ranking column (common for crypto turnover/volume and for stale stock snapshots), the top-N is arbitrary: return 0 rows and explain, or choose an active slot where the column is populated. COALESCE over all-NULL columns does not create a ranking.',
  '- For a plain "pick/list N" request without a metric, do not add a numeric ORDER BY or a numeric IS NOT NULL filter; use ORDER BY ticker or no ORDER. Only rank/filter by numeric columns when the user asked for that metric.',
  '- If the user asks for a field not in the column list (PE/EPS, industry, ST, listing date, fund flow, northbound), do not substitute an unrelated field. Return a query that yields 0 rows and explain the missing data in reason; only use a proxy if the user explicitly asks for one.',
  '- Prediction markets: price is the quote-currency price of an outcome token (not necessarily a probability). Some markets have Yes/No legs; for those use the Yes leg so one market appears once. Multi-outcome events can keep one row per outcome when the request is about those outcomes.',
  '- Crypto: when picking N instruments, prefer quote = \'USDT\' and avoid repeating the same base asset across quote pairs.',
  '- For "all" or a filter that may match more than 2000 rows, omit LIMIT; the host caps the result at 2000 and sets truncated. Do not write LIMIT 2000 as a stand-in for "all": the host cannot tell there are more rows, so truncated stays false. Use LIMIT N only when the user asked for a specific top-N.',
  '- Output one JSON object only, no code fences or prose.',

  '- venue and market are separate columns (e.g. venue = \'binance\' AND market = \'spot\'); slot ids like \'binance:spot\' are not values in the table.',
  '- Write the group name (2-8 words) in the user language.',
  '- refresh decides how later visits refresh this group. Use "sql" when re-running this SQL against the current snapshot always answers the prompt (pure catalog filters/rankings over the live snapshot).',
  '- Use "prompt" when the SQL embeds a membership list fetched from the web, or the prompt must be re-derived each visit because the web/source list or the approach can go stale. Prefer "sql"; only choose "prompt" when the saved SQL alone cannot keep answering the prompt.',
].join('\n');

/** 一次 SQL 执行结果。 */
interface SqlOutcome {
  readonly sql: string;
  readonly rows: readonly CatalogScreenRowLike[];
  readonly truncated: boolean;
}

/** 运行结果回给模型时保留的列。 */
const RESULT_SAMPLE_COLUMNS = [
  'venue', 'market', 'ticker', 'name', 'base', 'quote', 'asset_class', 'type', 'status',
  'price', 'change_pct', 'turnover', 'volume', 'market_cap',
] as const;

/** 结果行的字段投影（CSV 与模型样本共用）。 */
function rowValues(row: CatalogScreenRowLike): Record<(typeof RESULT_SAMPLE_COLUMNS)[number], unknown> {
  return {
    venue: row.venue,
    market: row.market,
    ticker: row.ticker,
    name: row.name,
    base: row.base,
    quote: row.quote,
    asset_class: row.assetClass,
    type: row.type,
    status: row.status,
    price: row.price,
    change_pct: row.changePct,
    turnover: row.turnover,
    volume: row.volume,
    market_cap: row.marketCap,
  };
}

/** 结果行的 JSON 安全投影；undefined 字段直接省略。 */
function sampleOf(rows: readonly CatalogScreenRowLike[], limit = RESULT_SAMPLE_ROWS): Array<Record<string, unknown>> {
  return rows.slice(0, limit).map((row) =>
    Object.fromEntries(Object.entries(rowValues(row)).filter(([, value]) => value !== undefined)));
}

/** 把完整结果写成 CSV；返回文件路径。 */
async function writeResultCsv(rows: readonly CatalogScreenRowLike[]): Promise<string> {
  const dir = join(tmpdir(), 'dsh-invest', 'dynamic');
  await mkdir(dir, { recursive: true });
  const file = join(dir, `screen-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.csv`);
  const escape = (value: unknown): string => {
    const text = value === undefined || value === null ? '' : String(value);
    return /[",\n\r]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const lines = rows.map((row) => {
    const values = rowValues(row);
    return RESULT_SAMPLE_COLUMNS.map((column) => escape(values[column])).join(',');
  });
  await writeFile(file, `${[RESULT_SAMPLE_COLUMNS.join(','), ...lines].join('\n')}\n`, 'utf8');
  return file;
}

/**
 * 把执行结果整理成给模型/客户端的形状。
 *
 * 结果过长时把完整行落成临时 CSV，只把样本、行数、文件路径交给模型；短结果
 * 直接带行。CSV 写失败不阻断分组创建。
 */
async function resultForModel(
  outcome: SqlOutcome,
  persist: boolean,
  warn?: (message: string) => void,
): Promise<{ summary: Record<string, unknown>; info: DynamicOutcome }> {
  const long = outcome.rows.length > RESULT_CSV_ROWS || outcome.truncated;
  let csvPath: string | undefined;
  if (persist && long) {
    try {
      csvPath = await writeResultCsv(outcome.rows);
    } catch (error) {
      warn?.(`完整结果写入 CSV 失败:${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const summary = {
    rowCount: outcome.rows.length,
    truncated: outcome.truncated,
    columns: RESULT_SAMPLE_COLUMNS,
    ...(csvPath === undefined
      ? { rows: sampleOf(outcome.rows) }
      : { csvPath, sampleRows: 5, rows: sampleOf(outcome.rows, 5) }),
  };
  return {
    summary,
    info: {
      rowCount: outcome.rows.length,
      truncated: outcome.truncated,
      ...(csvPath === undefined ? {} : { csvPath }),
    },
  };
}

/** 模型回复 → 一次 SQL 执行。 */
function runSql(catalog: CatalogLike, sql: string): SqlOutcome {
  const result = catalog.screen(sql, SCREEN_MAX_ROWS);
  return { sql, rows: result.rows, truncated: result.truncated };
}

/** 模型回复 → 计划/复核的 JSON。 */
function jsonOf(text: string): Record<string, unknown> {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) {
    const preview = text.replace(/\s+/gu, ' ').trim().slice(0, 500);
    throw new Error(preview === '' ? '模型没有返回 JSON' : `模型没有返回 JSON：${preview}`);
  }
  try {
    return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    throw new Error('模型返回的 JSON 无法解析');
  }
}

/** 刷新路径的模型回复；不认识的值视为没给。 */
function refreshOf(value: unknown): 'sql' | 'prompt' | undefined {
  return value === 'sql' || value === 'prompt' ? value : undefined;
}

/** 生成阶段的回复。 */
function planOf(text: string): {
  name?: string;
  sql: string;
  rationale?: string;
  refreshMode?: 'sql' | 'prompt';
} {
  const record = jsonOf(text);
  const sql = typeof record['sql'] === 'string' ? record['sql'].trim() : '';
  if (sql === '') throw new Error('模型没有返回 SQL');
  const name = typeof record['name'] === 'string'
    ? record['name'].replace(/\s+/g, ' ').trim().slice(0, 32)
    : '';
  const rationale = typeof record['reason'] === 'string' ? record['reason'].slice(0, 1_000) : undefined;
  const refreshMode = refreshOf(record['refresh']);
  return {
    sql,
    ...(name === '' ? {} : { name }),
    ...(rationale === undefined ? {} : { rationale }),
    ...(refreshMode === undefined ? {} : { refreshMode }),
  };
}

/** 复核阶段的回复；sql/refresh 可选。 */
function reviewOf(text: string): {
  name?: string;
  rationale?: string;
  sql?: string;
  refreshMode?: 'sql' | 'prompt';
} | undefined {
  let record: Record<string, unknown>;
  try {
    record = jsonOf(text);
  } catch {
    return undefined;
  }
  const name = typeof record['name'] === 'string'
    ? record['name'].replace(/\s+/g, ' ').trim().slice(0, 32)
    : '';
  const rationale = typeof record['reason'] === 'string' ? record['reason'].slice(0, 1_000) : undefined;
  const sql = typeof record['sql'] === 'string' ? record['sql'].trim() : '';
  const refreshMode = refreshOf(record['refresh']);
  return {
    ...(name === '' ? {} : { name }),
    ...(rationale === undefined ? {} : { rationale }),
    ...(sql === '' ? {} : { sql }),
    ...(refreshMode === undefined ? {} : { refreshMode }),
  };
}

/** 结构判据。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 带 `web_search`/`web_fetch` 的模型调用。
 *
 * 每个工具轮次把 assistant 的 tool-call 和 tool 结果按 harness 的消息形状回填，
 * 最多 4 轮；模型不再调用工具时的文本就是答案。web 缺席时退回纯文本调用。
 */
async function chatWithWeb(
  llm: LlmLike,
  input: DynamicRunInput,
  system: string,
  user: string,
  web: WebLike | undefined,
  warn?: (message: string) => void,
): Promise<string> {
  if (web === undefined) return chatText(llm, input, system, user);
  const messages: Array<Record<string, unknown>> = [{
    role: 'user',
    content: [{ type: 'text', text: user }],
  }];
  for (let round = 0; round < 4; round += 1) {
    let text = '';
    const calls = new Map<number, { id: string; name: string; arguments: string }>();
    for await (const chunk of llm.stream({
      provider: input.provider,
      model: input.model,
      system,
      messages,
      tools: WEB_TOOL_SCHEMAS,
      temperature: 0.2,
      maxTokens: 1_600,
    })) {
      const type = chunk['type'];
      if (type === 'text-delta') text += String(chunk['text'] ?? '');
      if (type === 'tool-call-delta') {
        const index = Number(chunk['index']);
        const call = calls.get(index) ?? { id: '', name: '', arguments: '' };
        call.id = String(chunk['id'] ?? call.id);
        if (typeof chunk['name'] === 'string' && chunk['name'] !== '') call.name = chunk['name'];
        call.arguments += String(chunk['argumentsDelta'] ?? '');
        calls.set(index, call);
      }
      if (type === 'block-end') {
        const block = chunk['block'];
        if (isRecord(block) && block['type'] === 'tool-call') {
          calls.set(Number(chunk['index']), {
            id: String(block['id'] ?? ''),
            name: String(block['name'] ?? ''),
            arguments: String(block['arguments'] ?? ''),
          });
        }
      }
      if (type === 'finish') {
        const reason = chunk['reason'];
        if (isRecord(reason) && (reason['kind'] === 'error' || reason['kind'] === 'aborted')) {
          const failure = isRecord(reason['failure']) ? String(reason['failure']['message'] ?? '') : '';
          throw new Error(failure === '' ? `模型结束:${String(reason['kind'])}` : failure);
        }
      }
    }
    const list = [...calls.values()].filter((call) => call.id !== '' && call.name !== '');
    if (list.length === 0) return text;
    messages.push({
      role: 'assistant',
      id: randomUUID(),
      content: [
        ...(text.trim() === '' ? [] : [{ type: 'text', text }]),
        ...list.map((call) => ({ type: 'tool-call', id: call.id, name: call.name, arguments: call.arguments })),
      ],
      source: { kind: 'model', provider: input.provider, model: input.model },
    });
    for (const call of list) {
      let args: Record<string, unknown> = {};
      try {
        const parsed: unknown = JSON.parse(call.arguments);
        if (isRecord(parsed)) args = parsed;
      } catch {
        // 参数不是 JSON：交给 runWebTool 返回可读失败。
      }
      const result = await runWebTool(web, call.name, args, input.provider);
      if (result.isError) warn?.(`web 工具 ${call.name} 失败：${result.text}`);
      messages.push({
        role: 'tool',
        id: randomUUID(),
        toolCallId: call.id,
        content: [{ type: 'text', text: result.text }],
        source: { kind: 'tool', callId: call.id },
        ...(result.isError ? { isError: true } : {}),
      });
    }
    messages.push({
      role: 'user',
      content: [{
        type: 'text',
        text: '工具结果已返回。现在只输出最终 JSON：{"name":"...","sql":"SELECT ...","refresh":"sql|prompt","reason":"..."}。优先用 ticker IN (...) 或 name IN (...) 把网页里的代码名单映射到 screen_instrument；网页名单会过期时 refresh 用 prompt，不要输出散文。',
      }],
    });
  }
  throw new Error('web 工具循环超过 4 轮');
}

/** 生成阶段：模型偶尔会回非 JSON（带散文/代码围栏/截断），重试一次再放弃。 */
async function planWithRetry(
  llm: LlmLike,
  input: DynamicRunInput,
  system: string,
  user: string,
  web: WebLike | undefined,
  warn?: (message: string) => void,
): Promise<{ name?: string; sql: string; rationale?: string; refreshMode?: 'sql' | 'prompt' }> {
  try {
    return planOf(await chatWithWeb(llm, input, system, user, web, warn));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    warn?.(`模型第一版回复无法解析，重试一次：${message}`);
    return planOf(await chatWithWeb(
      llm,
      input,
      system,
      `${user}\n\nPREVIOUS RESPONSE WAS NOT VALID JSON: ${message}\nReturn ONLY one JSON object with keys name, sql, refresh, reason.`,
      web,
      warn,
    ));
  }
}

/**
 * 生成 SQL、执行，再把运行结果交回模型复核。
 *
 * 复核可以只给名称/理由，也可以在结果明显不对时返回一条修正 SQL（还走同一套
 * 校验）。复核失败不阻断创建：退回生成阶段的结果。
 */
async function generateAndRun(
  llm: LlmLike,
  input: DynamicRunInput,
  catalog: CatalogLike,
  web: WebLike | undefined,
  persist: boolean,
  warn?: (message: string) => void,
): Promise<{
  plan: { sql: string; name?: string; rationale?: string; refreshMode?: 'sql' | 'prompt' };
  rows: readonly CatalogScreenRowLike[];
  truncated: boolean;
  outcome: DynamicOutcome;
}> {
  const webPrompt = web === undefined ? '' : `\n${WEB_PROMPT}`;
  const system = `${SYSTEM_PROMPT}${webPrompt}\n\nMARKETS (venue | market | asset_class | rows | state | title):\n${marketSummary(catalog)}`;
  const user = `USER QUERY:\n${input.prompt}`;
  let plan = await planWithRetry(llm, input, system, user, web, warn);
  let outcome: SqlOutcome;
  try {
    outcome = runSql(catalog, plan.sql);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const corrected = await planWithRetry(
      llm,
      input,
      system,
      `${user}\n\nPREVIOUS SQL FAILED:\n${message}\nPREVIOUS SQL:\n${plan.sql}\nReturn corrected JSON.`,
      web,
      warn,
    );
    try {
      outcome = runSql(catalog, corrected.sql);
      plan = corrected;
    } catch (retryError) {
      const retryMessage = retryError instanceof Error ? retryError.message : String(retryError);
      throw new Error(`模型给出的 SQL 无法执行:${retryMessage}`);
    }
  }
  const firstView = await resultForModel(outcome, persist, warn);
  try {
    const review = reviewOf(await chatWithWeb(
      llm,
      input,
      `${system}\n\nRESULT REVIEW: the host already ran your SQL under a read-only guard (single SELECT over screen_instrument, LIMIT 2000, 15s hint). Inspect the result and return {"name":"...","refresh":"sql|prompt","reason":"..."}; keep or correct the refresh decision — "prompt" means later visits must re-derive from the prompt (e.g. the SQL hardcodes a web-fetched list), "sql" means re-running this SQL always answers. If the result is empty, check for NULL-dropping predicates (status <> 'delisted', comparisons on nullable numerics) and return a corrected SQL instead of accepting it. If the sample rows have the ranking column all NULL, or the rationale admits the ranking is arbitrary, treat the result as wrong: return a corrected SQL that yields 0 rows with the reason (or a different active slot). Do not accept mixed-venue filling or proxies for missing fields. If the result is a web-sourced membership list for a missing field, accept it even though the SQL cannot order by that field; check the cited source URLs instead of rejecting it for lacking that column. If the rows were long, the full result was saved to the csvPath in RESULT; cite that path in the reason when useful. Include "sql" only if the result is clearly wrong; a corrected SQL must follow the same rules.`,
      `${user}\n\nSQL:\n${plan.sql}\n\nRESULT:\n${JSON.stringify(firstView.summary)}`,
      web,
      warn,
    ));
    if (review !== undefined) {
      let finalSql = plan.sql;
      let finalRows = outcome.rows;
      let finalTruncated = outcome.truncated;
      let finalOutcome = firstView.info;
      if (review.sql !== undefined && review.sql !== plan.sql) {
        try {
          const corrected = runSql(catalog, review.sql);
          finalSql = corrected.sql;
          finalRows = corrected.rows;
          finalTruncated = corrected.truncated;
          finalOutcome = (await resultForModel(corrected, persist, warn)).info;
        } catch (error) {
          warn?.(`复核 SQL 未通过校验，保留原结果:${error instanceof Error ? error.message : String(error)}`);
        }
      }
      const finalName = review.name ?? plan.name;
      const finalRationale = review.rationale ?? plan.rationale;
      const finalRefresh = review.refreshMode ?? plan.refreshMode;
      return {
        plan: {
          sql: finalSql,
          ...(finalName === undefined ? {} : { name: finalName }),
          ...(finalRationale === undefined ? {} : { rationale: finalRationale }),
          ...(finalRefresh === undefined ? {} : { refreshMode: finalRefresh }),
        },
        rows: finalRows,
        truncated: finalTruncated,
        outcome: finalOutcome,
      };
    }
  } catch (error) {
    warn?.(`运行结果复核失败，保留生成阶段结果:${error instanceof Error ? error.message : String(error)}`);
  }
  return { plan, rows: outcome.rows, truncated: outcome.truncated, outcome: firstView.info };
}

/** SQL 行 → 去重后的自选条目，保持 SQL 的顺序。 */
function selectionsOf(rows: readonly CatalogScreenRowLike[]): DynamicSelection[] {
  const seen = new Set<string>();
  const out: DynamicSelection[] = [];
  for (const row of rows) {
    const venue = row.venue.trim();
    const ticker = row.ticker.trim();
    if (venue === '' || ticker === '') continue;
    const market = row.market.trim();
    const key = `${venue}\u0000${market}\u0000${ticker}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      venue,
      ticker,
      ...(market === '' ? {} : { market }),
      ...(row.name === undefined || row.name.trim() === '' ? {} : { name: row.name }),
    });
    if (out.length >= DYNAMIC_SELECTION_LIMIT) break;
  }
  return out;
}

/** 运行一次并写回 group。 */
export async function runDynamic(
  deps: DynamicHostDeps,
  scope: WatchlistScope,
  input: DynamicRunInput,
  existingGroupId?: string,
  options: DynamicRunOptions = {},
): Promise<{ document: WatchlistDocument; groupId: string; outcome?: DynamicOutcome }> {
  const read = await deps.service.get(scope);
  if (!read.ok) throw new Error(read.message ?? read.code);
  const document = read.document;
  const now = Date.now();
  const groupId = existingGroupId ?? input.groupId ?? dynamicGroupId(now);
  const existing = document.groups.find((group) => group.id === groupId);
  if (existingGroupId !== undefined && existing === undefined) throw new Error('动态分组不存在');
  const catalog = deps.catalog?.();
  if (catalog === undefined) throw new Error('标的目录还没就绪');
  const named = input.name?.trim();
  const baseGroup = existing ?? dynamicGroup(
    groupId,
    named === undefined || named === '' ? input.prompt.slice(0, 28) : named,
    document.groups.length,
    input,
  );
  const previous = existing?.dynamic;
  const mode = options.mode ?? (previous !== undefined
    && previous.prompt === input.prompt
    && previous.provider === input.provider
    && previous.model === input.model
    ? 'refresh'
    : 'generate');
  const running: WatchlistGroup = {
    ...baseGroup,
    dynamic: {
      ...(baseGroup.dynamic ?? {
        prompt: input.prompt,
        provider: input.provider,
        model: input.model,
      }),
      prompt: input.prompt,
      provider: input.provider,
      model: input.model,
      lastRunAt: now,
      lastStatus: 'running',
    },
  };
  try {
    let rows: readonly CatalogScreenRowLike[] | undefined;
    let sql: string | undefined;
    let generatedName: string | undefined;
    let rationale: string | undefined;
    let outcome: DynamicOutcome | undefined;
    /** 创建/重写 SQL 时模型一并给出的刷新路径；缺省按只重跑 SQL。 */
    let refreshMode: 'sql' | 'prompt' | undefined = previous?.refreshMode;
    const persistResult = options.persistResult === true;
    if (mode === 'refresh' && previous !== undefined
      && refreshMode !== 'prompt' && previous.sql !== undefined) {
      try {
        const result = catalog.screen(previous.sql, SCREEN_MAX_ROWS);
        rows = result.rows;
        sql = previous.sql;
        rationale = previous.rationale;
        if (persistResult) {
          outcome = (await resultForModel(
            { sql: previous.sql, rows: result.rows, truncated: result.truncated },
            true,
            deps.warn,
          )).info;
        }
      } catch (error) {
        // SQL 过期或目录 schema 变了：回到模型重写。
        deps.warn?.(`已保存的 SQL 执行失败，按问句重新生成:${error instanceof Error ? error.message : String(error)}`);
        outcome = undefined;
      }
    }
    if (rows === undefined || sql === undefined) {
      if (deps.llm === undefined) throw new Error('宿主没有可用的 llm 服务');
      const generated = await generateAndRun(deps.llm, input, catalog, deps.web, persistResult, deps.warn);
      rows = generated.rows;
      sql = generated.plan.sql;
      generatedName = generated.plan.name;
      rationale = generated.plan.rationale;
      refreshMode = generated.plan.refreshMode ?? refreshMode;
      outcome = generated.outcome;
    }
    const selections = selectionsOf(rows);
    const completedName = named !== undefined && named !== ''
      ? named
      : existing !== undefined
        ? existing.name
        : generatedName ?? input.prompt.slice(0, 28);
    const { lastError: _previousError, ...dynamicBase } = running.dynamic!;
    const completed: WatchlistGroup = {
      ...running,
      name: completedName,
      dynamic: {
        ...dynamicBase,
        sql,
        refreshMode: refreshMode ?? 'sql',
        lastStatus: 'ok',
        lastRunAt: Date.now(),
        ...(rationale === undefined ? {} : { rationale }),
      },
    };
    let baseDocument = document;
    let baseRevision = document.revision;
    for (let attempt = 0; ; attempt += 1) {
      // 每次重试都基于**最新文档**重建：只替换目标分组，不覆盖其它分组的新增。
      const groups = existing === undefined
        ? [...baseDocument.groups, completed]
        : baseDocument.groups.map((group) => group.id === groupId ? completed : group);
      const items = replaceGroupItems(baseDocument, groupId, selections, now);
      const commit = await deps.service.commit(scope, [{
        kind: 'patch',
        patch: { groups, items },
      }], baseRevision);
      if (commit.ok) {
        return { document: commit.document, groupId, ...(outcome === undefined ? {} : { outcome }) };
      }
      if (commit.code !== 'stale-revision' || attempt >= 2) throw new Error(commit.message ?? commit.code);
      const fresh = await deps.service.get(scope);
      if (!fresh.ok) throw new Error(fresh.message ?? fresh.code);
      baseDocument = fresh.document;
      baseRevision = fresh.document.revision;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const failed: WatchlistGroup = {
      ...running,
      dynamic: {
        ...running.dynamic!,
        lastStatus: 'error',
        lastRunAt: Date.now(),
        lastError: message.slice(0, 1_000),
      },
    };
    // 新建失败不落一个空 group：用户看到的是「创建失败」，不是一条坏的分组。
    if (existing !== undefined) {
      const groups = document.groups.map((group) => group.id === groupId ? failed : group);
      const commit = await deps.service.commit(scope, [{ kind: 'patch', patch: { groups } }], document.revision);
      if (!commit.ok) deps.warn?.(`动态分组失败状态未写入:${commit.message}`);
    }
    throw error;
  }
}

/** 刷新已存分组：缺省字段取分组自己的定义。 */
export async function refreshDynamic(
  deps: DynamicHostDeps,
  scope: WatchlistScope,
  input: DynamicRefreshInput,
  options: DynamicRunOptions = {},
): Promise<{ document: WatchlistDocument; groupId: string; outcome?: DynamicOutcome }> {
  const read = await deps.service.get(scope);
  if (!read.ok) throw new Error(read.message ?? read.code);
  const group = read.document.groups.find((one) => one.id === input.groupId);
  if (group === undefined) throw new Error('动态分组不存在');
  const dynamic = group.dynamic;
  if (dynamic === undefined) throw new Error(`分组不是动态分组：${group.name}`);
  return runDynamic(deps, scope, {
    ...(input.name === undefined ? {} : { name: input.name }),
    prompt: input.prompt ?? dynamic.prompt,
    provider: input.provider ?? dynamic.provider,
    model: input.model ?? dynamic.model,
    groupId: input.groupId,
  }, input.groupId, options);
}

/** 路由处理。 */
export async function handleDynamicRoute(
  req: DynamicRequestLike,
  res: DynamicResponseLike,
  deps: DynamicHostDeps,
): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://dsh-invest.local');
  if (!url.pathname.startsWith(`${DYNAMIC_PREFIX}/dynamic/`)) return false;
  if (!isLoopback(req)) { send(res, 403, { code: 'forbidden', message: '动态分组路由只允许本机访问。' }); return true; }
  const method = (req.method ?? 'GET').toUpperCase();
  if ((method === 'POST' || method === 'PUT' || method === 'PATCH') && !isJsonRequest(req)) {
    send(res, 415, { code: 'unsupported-media-type', message: '只接受 application/json。' });
    return true;
  }
  const route = url.pathname.slice(`${DYNAMIC_PREFIX}/dynamic/`.length);
  if (route === 'models') {
    if (method !== 'GET') { send(res, 405, { code: 'method-not-allowed' }); return true; }
    const models = await listModels(deps.llm);
    const preferred = deps.defaultModel;
    send(res, 200, {
      models,
      ...(preferred === undefined ? {} : {
        default: { provider: preferred.provider, id: preferred.model },
      }),
    });
    return true;
  }
  if (route !== 'create' && route !== 'run') {
    send(res, 404, { code: 'not-found' });
    return true;
  }
  if (method !== 'POST') { send(res, 405, { code: 'method-not-allowed' }); return true; }
  const text = await readBody(req);
  if (text === undefined) { send(res, 413, { code: 'too-large' }); return true; }
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { send(res, 400, { code: 'bad-json' }); return true; }
  let scope: WatchlistScope;
  try {
    scope = scopeFor(req, deps.sessions);
  } catch (error) {
    send(res, 400, { code: 'bad-scope', message: error instanceof Error ? error.message : String(error) });
    return true;
  }
  const persistResult = (raw as { persistResult?: unknown }).persistResult === true;
  if (route === 'create') {
    const parsed = normalizeInput(raw);
    if ('error' in parsed) { send(res, 400, { code: 'bad-args', message: parsed.error }); return true; }
    try {
      const result = await runDynamic(deps, scope, parsed.input, undefined, { persistResult: true });
      send(res, 200, result);
    } catch (error) {
      send(res, 502, { code: 'dynamic-failed', message: error instanceof Error ? error.message : String(error) });
    }
    return true;
  }
  const parsed = normalizeRefreshInput(raw);
  if ('error' in parsed) { send(res, 400, { code: 'bad-args', message: parsed.error }); return true; }
  try {
    const result = await refreshDynamic(deps, scope, parsed.input, { persistResult });
    send(res, 200, result);
  } catch (error) {
    send(res, 502, { code: 'dynamic-failed', message: error instanceof Error ? error.message : String(error) });
  }
  return true;
}

function isJsonRequest(req: DynamicRequestLike): boolean {
  const raw = req.headers?.['content-type'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value.trim() === '') return true;
  return /^application\/json(?:\s*;|$)/iu.test(value.trim());
}
