/**
 * `transaction.csv`：一行一笔订单的人读台账。
 *
 * 文件只有一张表(表头 + 订单行)，订单状态变化时**重写该行**而不是追加一条新行：
 * 人打开文件看到的应该是「这笔单最后怎么样」，而不是一串中间态。重写走
 * `FileStore.replace`(tmp → fsync → rename)，不会留下半张表。
 *
 * 机器侧仍需要 `clientOrderId` 来定位部分成交/撤单/未知单，所以表头在你给的
 * 列之外扩展出「委托编号 / 账户编号 / 交易所订单号 / 只减仓 / 退出计划 / 成交时间」。
 *
 * 读侧把订单行折回 `intent` / `fill` 记录，`session.summaries`、paper 重建与 Executor Session 页
 * 的决策流继续消费同一套形状，不必各自认识 CSV。
 *
 * @module dsh-invest/host/trading/order-ledger
 */

import { instrumentKeyOf, orderEntryTypeOf, type OrderIntent, type OrderInstrumentRef } from '../../shared/trading/index.ts';
import { instrumentOfRaw } from './order-state.ts';
import type { FileStore } from './file-store.ts';
import { csvDate, csvClock, csvNumber, csvTime, encodeCsv, parseCsv, parseCsvTime, type CsvRow } from './csv.ts';

/** 表头:你给的 16 列 + 标的身份与机器侧必须落盘的字段。 */
export const TRANSACTION_HEADERS = [
  '日期', '委托时间', '品种', '标的', 'venue', '市场', '交易类型', '下单类型', '成交数量', '成交价', '成交额',
  '委托数量', '委托价格', '平仓盈亏', '手续费', '退出原因', '状态', '最后更新时间', '委托编号',
  '账户编号', '交易所订单号', '只减仓', '退出计划', '成交时间',
  '条件类型', '触发价', '生效时间', '只做Maker', '追踪比例', '追踪激活价',
] as const;

/** 订单行的内部形状(数量和成交额带方向)。 */
interface OrderRow {
  clientOrderId: string;
  placedAt: number;
  updatedAt: number;
  instrument: OrderInstrumentRef;
  side: 'buy' | 'sell';
  type: 'limit' | 'market';
  qty: number;
  limitPrice?: number;
  filledQty: number;
  filledNotional: number;
  filledAvgPrice?: number;
  filledAt?: number;
  fee?: number;
  realizedPnl: number;
  reason: string;
  exitPlan?: string;
  status: string;
  accountId?: string;
  venueOrderId?: string;
  reduceOnly?: boolean;
  entryType?: string;
  triggerPrice?: number;
  timeInForce?: string;
  postOnly?: boolean;
  trailingPercent?: number;
  trailingActivation?: number;
}

/** 订单状态的人话。 */
const STATUS = {
  pending: '待成交',
  partial: '部分成交',
  filled: '全部成交',
  canceled: '已撤销',
  resolved: '已确认未成交',
  unknown: '未知',
} as const;

/** 把中文台账状态折成客户端可翻译的 code。 */
function statusCode(status: string): string {
  if (status === STATUS.partial) return 'partiallyFilled';
  if (status === STATUS.filled) return 'filled';
  if (status === STATUS.canceled) return 'canceled';
  if (status === STATUS.resolved) return 'resolved';
  if (status === STATUS.unknown) return 'unknown';
  return 'open';
}

/** 退出计划在「退出原因」里的行前缀(CSV 一格内换行)。 */
const EXIT_PLAN_PREFIX = '退出计划: ';

/** 台账读侧接口。 */
export interface OrderLedger {
  initialize(): Promise<void>;
  /** 应用一条 journal 事件并重写 CSV;返回折回后的 synthetic seq。 */
  apply(record: Record<string, unknown>, at: number): Promise<number>;
  /** 折回 `intent` / `fill` / 状态事件。 */
  readTransactions(): Promise<{ records: Array<Record<string, unknown>>; lastSeq: number }>;
  lastSeq(): Promise<number>;
}

/** 错误码。 */
function codeOf(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error && typeof (error as { code?: unknown }).code === 'string'
    ? (error as { code: string }).code
    : undefined;
}

/** 普通对象。 */
function objectOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 有限数字。 */
function finiteOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** 非空字符串。 */
function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/** 方向。 */
function sideOf(value: unknown): 'buy' | 'sell' | undefined {
  return value === 'buy' || value === 'sell' ? value : undefined;
}

/** 台账读数字;`-`/空/非有限数都是 undefined。 */
function numberOf(value: string | undefined): number | undefined {
  if (value === undefined || value === '' || value === '-') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * 从 CSV 的两列读结构化标的；venue 或 ticker 缺一不可。
 * @param venue - `venue` 格。
 * @param ticker - `标的` 格。
 * @param market - `市场` 格；`-` 与空表示单市场 venue。
 * @returns 结构化标的；缺必要列时 undefined。
 */
function instrumentOfCells(venue: string | undefined, ticker: string | undefined, market: string | undefined): OrderInstrumentRef | undefined {
  const venueText = (venue ?? '').trim();
  const tickerText = (ticker ?? '').trim();
  const marketText = (market ?? '').trim();
  if (venueText === '' || tickerText === '') return undefined;
  return {
    venue: venueText,
    ticker: tickerText,
    ...(marketText === '' || marketText === '-' ? {} : { market: marketText }),
  };
}

/** 从「退出原因」拆回 reason / exitPlan。 */
function splitReason(cell: string): { basis: string; exitPlan?: string } {
  const index = cell.indexOf(`\n${EXIT_PLAN_PREFIX}`);
  if (index < 0) {
    if (cell.startsWith(EXIT_PLAN_PREFIX)) return { basis: '', exitPlan: cell.slice(EXIT_PLAN_PREFIX.length) };
    return { basis: cell };
  }
  const exitPlan = cell.slice(index + 1 + EXIT_PLAN_PREFIX.length);
  return { basis: cell.slice(0, index), ...(exitPlan === '' ? {} : { exitPlan }) };
}

/** 重建每笔订单的已实现盈亏(FIFO,成交按订单均价)。 */
function recomputeRealized(rows: readonly OrderRow[]): void {
  interface Lot { side: 'buy' | 'sell'; qty: number; price: number }
  const books = new Map<string, Lot[]>();
  for (const row of rows) row.realizedPnl = 0;
  for (const row of [...rows].sort((left, right) => left.placedAt - right.placedAt)) {
    if (row.filledQty === 0) continue;
    const price = row.filledAvgPrice ?? Math.abs(row.filledNotional / row.filledQty);
    let remaining = Math.abs(row.filledQty);
    const key = instrumentKeyOf(row.instrument);
    const book = books.get(key) ?? [];
    if (book.length > 0 && book[0]!.side !== row.side) {
      while (remaining > 0 && book.length > 0 && book[0]!.side !== row.side) {
        const lot = book[0]!;
        const take = Math.min(lot.qty, remaining);
        row.realizedPnl += (price - lot.price) * take * (lot.side === 'buy' ? 1 : -1);
        lot.qty -= take;
        remaining -= take;
        if (lot.qty <= 0.0000000001) book.shift();
      }
    }
    if (remaining > 0) book.push({ side: row.side, qty: remaining, price });
    books.set(key, book);
  }
}

/** 一行订单折回多少条 synthetic 记录(intent/fill/accepted/closed/resolved)。 */
function syntheticCount(row: OrderRow): number {
  let count = 1;
  if (row.filledQty !== 0) count += 1;
  if (row.type === 'limit' && (row.status === STATUS.pending || row.status === STATUS.partial)) count += 1;
  if (row.status === STATUS.unknown) count += 1;
  if (row.status === STATUS.canceled || row.status === STATUS.resolved) count += 1;
  return count;
}

/**
 * 造一个 transaction.csv 台账。
 * @param options - store、路径、executorSession/account 身份。
 * @returns 台账。
 */
export function createOrderLedger(options: {
  readonly store: FileStore;
  readonly path: string;
  readonly executorSessionId: string;
  /** 回测没有账户;paper/testnet/live 的成交要带回去,paper 重建靠它。 */
  readonly accountId?: string;
}): OrderLedger {
  const { store, path, executorSessionId, accountId } = options;
  let rows: OrderRow[] | undefined;
  /** `rows` 对应的文件身份（mtimeMs + size）；外部追加/重写后必须失效。 */
  let rowsIdentity: string | undefined;
  /** `readTransactions` 的派生记录缓存；资产页/策略 NAV 每轮都读同一份台账。 */
  let transactions: { identity: string; records: Array<Record<string, unknown>>; lastSeq: number } | undefined;
  let queue: Promise<unknown> = Promise.resolve();

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const next = queue.then(task);
    queue = next.then(() => undefined, () => undefined);
    return next;
  };

  async function text(): Promise<string | undefined> {
    try {
      return await store.readText(path);
    } catch (error) {
      if (codeOf(error) === 'ENOENT') return undefined;
      throw error;
    }
  }

  /** 文件的 stat 身份；ENOENT 也返回一个稳定值，文件出现后身份自然变化。 */
  async function identityOf(): Promise<string> {
    try {
      const info = await store.stat(path);
      return `${info.mtimeMs}:${info.size}`;
    } catch (error) {
      if (codeOf(error) === 'ENOENT') return 'missing';
      throw error;
    }
  }

  async function load(): Promise<OrderRow[]> {
    /*
     * 文件是权威，但不必每次重读：读写都在同一 stat 身份内时，内存里的 rows
     * 就是那份 CSV。外部追加/重写会改 mtime 或 size，下一次读自然重新解析。
     */
    const identity = await identityOf();
    if (rows !== undefined && rowsIdentity === identity) return rows;
    const content = await text();
    if (content === undefined || content.trim() === '') {
      rows = [];
      rowsIdentity = identity;
      return rows;
    }
    const table = parseCsv(content);
    if (table.length === 0) {
      rows = [];
      rowsIdentity = identity;
      return rows;
    }
    const header = table[0]!;
    const index = (name: string): number => header.indexOf(name);
    const idIndex = index('委托编号');
    if (idIndex < 0) throw new Error('journal corrupt: transaction.csv missing 委托编号');
    const placedIndex = index('日期');
    const clockIndex = index('委托时间');
    const tickerIndex = index('标的');
    const venueColumnIndex = index('venue');
    const marketIndex = index('市场');
    /*
     * 旧表只有压过的 `标的`（`BTCUSDT`），没有 venue/市场 列。展开那个串是有损的，
     * 所以旧行整体丢弃，不从串里反解身份。
     */
    if (tickerIndex < 0 || venueColumnIndex < 0 || marketIndex < 0) {
      rows = [];
      rowsIdentity = identity;
      return rows;
    }
    const sideIndex = index('交易类型');
    const typeIndex = index('下单类型');
    const qtyIndex = index('委托数量');
    const limitIndex = index('委托价格');
    const filledIndex = index('成交数量');
    const avgIndex = index('成交价');
    const notionalIndex = index('成交额');
    const feeIndex = index('手续费');
    const reasonIndex = index('退出原因');
    const statusIndex = index('状态');
    const updatedIndex = index('最后更新时间');
    const accountIndex = index('账户编号');
    const venueOrderIdIndex = index('交易所订单号');
    const reduceIndex = index('只减仓');
    const planIndex = index('退出计划');
    const filledAtIndex = index('成交时间');
    const entryIndex = index('条件类型');
    const triggerIndex = index('触发价');
    const tifIndex = index('生效时间');
    const postOnlyIndex = index('只做Maker');
    const trailingIndex = index('追踪比例');
    const trailingActivationIndex = index('追踪激活价');
    const values: OrderRow[] = [];
    for (const row of table.slice(1)) {
      const clientOrderId = row[idIndex]?.trim() ?? '';
      const sideText = (row[sideIndex] ?? '').trim();
      // 形状不对的行跳过:不把非法方向/零数量/无价格的成交猜成真实订单。
      if (clientOrderId === '' || (sideText !== '买' && sideText !== '卖')) continue;
      const instrument = instrumentOfCells(row[venueColumnIndex], row[tickerIndex], row[marketIndex]);
      if (instrument === undefined) continue;
      const qty = numberOf(row[qtyIndex]);
      const filledQty = numberOf(row[filledIndex]) ?? 0;
      const avg = numberOf(row[avgIndex]);
      if (qty === undefined || qty === 0) continue;
      if (filledQty !== 0 && (avg === undefined || avg <= 0)) continue;
      const date = row[placedIndex] ?? '';
      const clock = row[clockIndex] ?? '';
      const placedAt = parseCsvTime(`${date} ${clock}`) ?? parseCsvTime(`${date} 00:00:00`) ?? 0;
      const updatedAt = parseCsvTime(row[updatedIndex] ?? '') ?? placedAt;
      const rawReason = row[reasonIndex] ?? '';
      const reason = splitReason(rawReason);
      const exitPlan = textOf(row[planIndex]) ?? reason.exitPlan;
      const reduceText = (row[reduceIndex] ?? '').trim();
      values.push({
        clientOrderId,
        placedAt,
        updatedAt,
        instrument,
        side: sideText === '卖' ? 'sell' : 'buy',
        type: (row[typeIndex] ?? '') === '市价单' ? 'market' : 'limit',
        qty,
        ...(numberOf(row[limitIndex]) === undefined ? {} : { limitPrice: numberOf(row[limitIndex]) }),
        filledQty,
        filledNotional: numberOf(row[notionalIndex]) ?? filledQty * (avg ?? 0),
        ...(avg === undefined ? {} : { filledAvgPrice: avg }),
        ...(parseCsvTime(row[filledAtIndex] ?? '') === undefined ? {} : { filledAt: parseCsvTime(row[filledAtIndex] ?? '') }),
        ...(numberOf(row[feeIndex]) === undefined ? {} : { fee: numberOf(row[feeIndex]) }),
        realizedPnl: numberOf(row[index('平仓盈亏')]) ?? 0,
        reason: reason.basis,
        ...(exitPlan === undefined ? {} : { exitPlan }),
        status: row[statusIndex] ?? STATUS.pending,
        ...(textOf(row[accountIndex]) === undefined ? {} : { accountId: textOf(row[accountIndex]) }),
        ...(textOf(row[venueOrderIdIndex]) === undefined ? {} : { venueOrderId: textOf(row[venueOrderIdIndex]) }),
        ...(reduceText === '是' || reduceText === 'true' || reduceText === '1' ? { reduceOnly: true } : {}),
        ...(textOf(row[entryIndex]) === undefined ? {} : { entryType: textOf(row[entryIndex]) }),
        ...(numberOf(row[triggerIndex]) === undefined ? {} : { triggerPrice: numberOf(row[triggerIndex]) }),
        ...(textOf(row[tifIndex]) === undefined ? {} : { timeInForce: textOf(row[tifIndex]) }),
        ...(postOnlyIndex < 0 ? {} : (row[postOnlyIndex] ?? '').trim() === '是' || (row[postOnlyIndex] ?? '').trim() === 'true' ? { postOnly: true } : {}),
        ...(numberOf(row[trailingIndex]) === undefined ? {} : { trailingPercent: numberOf(row[trailingIndex]) }),
        ...(numberOf(row[trailingActivationIndex]) === undefined ? {} : { trailingActivation: numberOf(row[trailingActivationIndex]) }),
      });
    }
    recomputeRealized(values);
    rows = values;
    rowsIdentity = identity;
    return rows;
  }

  function encodeRows(values: readonly OrderRow[]): string {
    const body = [...values]
      .sort((left, right) => left.placedAt - right.placedAt)
      .map((row): CsvRow => [
        csvDate(row.placedAt),
        csvClock(row.placedAt),
        '加密货币',
        row.instrument.ticker,
        row.instrument.venue,
        row.instrument.market ?? '-',
        row.side === 'buy' ? '买' : '卖',
        row.type === 'market' ? '市价单' : '限价单',
        csvNumber(row.filledQty),
        row.filledQty === 0 ? '-' : csvNumber(row.filledAvgPrice ?? Math.abs(row.filledNotional / row.filledQty)),
        csvNumber(row.filledNotional),
        csvNumber(row.qty),
        row.limitPrice === undefined ? '-' : csvNumber(row.limitPrice),
        csvNumber(row.realizedPnl),
        row.fee === undefined ? '-' : csvNumber(row.fee),
        row.reason,
        row.status,
        csvTime(row.updatedAt),
        row.clientOrderId,
        row.accountId ?? '',
        row.venueOrderId ?? '',
        row.reduceOnly === true ? '是' : '否',
        row.exitPlan ?? '',
        row.filledAt === undefined ? '-' : csvTime(row.filledAt),
        row.entryType ?? '',
        row.triggerPrice === undefined ? '-' : csvNumber(row.triggerPrice),
        row.timeInForce ?? '',
        row.postOnly === true ? '是' : '否',
        row.trailingPercent === undefined ? '-' : csvNumber(row.trailingPercent),
        row.trailingActivation === undefined ? '-' : csvNumber(row.trailingActivation),
      ]);
    return encodeCsv([TRANSACTION_HEADERS, ...body]);
  }

  async function save(values: readonly OrderRow[]): Promise<void> {
    await store.replace(path, encodeRows(values));
    // 写后文件身份变了；清掉缓存，下一次读会重新取身份并按需解析。
    rows = undefined;
    rowsIdentity = undefined;
    transactions = undefined;
  }

  function rowOf(values: OrderRow[], id: string): OrderRow {
    let row = values.find((entry) => entry.clientOrderId === id);
    if (row === undefined) {
      row = {
        clientOrderId: id, placedAt: 0, updatedAt: 0, instrument: { venue: '', ticker: '' }, side: 'buy', type: 'limit',
        qty: 0, filledQty: 0, filledNotional: 0, realizedPnl: 0, reason: '', status: STATUS.pending,
      };
      values.push(row);
    }
    return row;
  }

  return {
    initialize() {
      return enqueue(async () => {
        if (await text() !== undefined) return;
        await store.replace(path, encodeCsv([TRANSACTION_HEADERS]));
      });
    },

    apply(record, at) {
      return enqueue(async () => {
        const values = await load();
        const type = record['type'];
        if (type === 'intent') {
          const intent = objectOf(record['intent']);
          const id = textOf(intent?.['clientOrderId']) ?? textOf(record['clientOrderId']);
          if (id !== undefined && intent !== undefined) {
            const row = rowOf(values, id);
            row.placedAt = row.placedAt === 0 ? at : row.placedAt;
            row.updatedAt = at;
            row.instrument = instrumentOfRaw(intent['instrument']) ?? row.instrument;
            row.side = sideOf(intent['side']) ?? row.side;
            row.type = intent['type'] === 'market' ? 'market' : 'limit';
            row.qty = (sideOf(intent['side']) === 'sell' ? -1 : 1) * Math.abs(finiteOf(intent['qty']) ?? 0);
            const limit = finiteOf(intent['limitPrice']);
            if (limit !== undefined) row.limitPrice = limit;
            row.reason = textOf(intent['basis']) ?? '';
            row.exitPlan = textOf(intent['exitPlan']);
            row.reduceOnly = intent['reduceOnly'] === true;
            row.accountId = textOf(intent['accountId']) ?? row.accountId;
            row.entryType = orderEntryTypeOf(intent as unknown as OrderIntent);
            row.triggerPrice = finiteOf(intent['stopPrice']);
            row.timeInForce = textOf(intent['timeInForce']);
            row.postOnly = intent['postOnly'] === true;
            const trailing = objectOf(intent['trailingStop']);
            row.trailingPercent = finiteOf(trailing?.['percent']);
            row.trailingActivation = finiteOf(trailing?.['activationPrice']);
            row.status = STATUS.pending;
          }
        } else if (type === 'fill') {
          const fill = objectOf(record['fill']);
          const id = textOf(fill?.['clientOrderId']);
          const signedQty = finiteOf(fill?.['qty']);
          const price = finiteOf(fill?.['price']);
          if (id !== undefined && fill !== undefined && signedQty !== undefined && price !== undefined) {
            const row = rowOf(values, id);
            const side = sideOf(fill['side']) ?? row.side;
            const fillInstrument = instrumentOfRaw(fill['instrument']);
            if (fillInstrument !== undefined) row.instrument = fillInstrument;
            row.side = side;
            if (row.placedAt === 0) row.placedAt = finiteOf(fill['at']) ?? at;
            row.filledQty += (side === 'sell' ? -1 : 1) * Math.abs(signedQty);
            row.filledNotional += (side === 'sell' ? -1 : 1) * Math.abs(signedQty) * price;
            row.filledAvgPrice = Math.abs(row.filledNotional / row.filledQty);
            const fee = finiteOf(fill['feeNotional']);
            if (fee !== undefined) row.fee = (row.fee ?? 0) + fee;
            row.updatedAt = finiteOf(fill['at']) ?? at;
            if (row.qty === 0) row.qty = row.filledQty;
            row.status = Math.abs(row.filledQty) >= Math.abs(row.qty) ? STATUS.filled : STATUS.partial;
            row.accountId = textOf(fill['accountId']) ?? accountId ?? row.accountId;
            row.venueOrderId = textOf(fill['venueOrderId']) ?? row.venueOrderId;
            row.filledAt = finiteOf(fill['at']) ?? row.filledAt;
          }
        } else if (type === 'order-accepted') {
          const intent = objectOf(record['intent']);
          const id = textOf(intent?.['clientOrderId']);
          if (id !== undefined) {
            const row = rowOf(values, id);
            row.updatedAt = at;
            row.status = row.filledQty === 0 ? STATUS.pending : STATUS.partial;
            const order = objectOf(record['order']);
            row.accountId = textOf(order?.['accountId']) ?? row.accountId;
            row.venueOrderId = textOf(order?.['venueOrderId']) ?? row.venueOrderId;
          }
        } else if (type === 'order-closed' || type === 'order-resolved') {
          const id = textOf(record['clientOrderId']);
          if (id !== undefined) {
            const row = rowOf(values, id);
            row.updatedAt = at;
            if (type === 'order-resolved') row.status = STATUS.resolved;
            else row.status = record['resolution'] === 'canceled'
              ? STATUS.canceled
              : Math.abs(row.filledQty) >= Math.abs(row.qty) ? STATUS.filled : STATUS.canceled;
          }
        } else if (type === 'order-unknown') {
          const intent = objectOf(record['intent']);
          const id = textOf(intent?.['clientOrderId']);
          if (id !== undefined) {
            const row = rowOf(values, id);
            row.updatedAt = at;
            row.status = STATUS.unknown;
          }
        }
        recomputeRealized(values);
        await save(values);
        return values.reduce((sum, row) => sum + syntheticCount(row), 0);
      });
    },

    readTransactions() {
      return enqueue(async () => {
        // 文件是权威：load() 自己按 stat 身份判断是否需要重读，外部追加仍可见。
        const identity = await identityOf();
        if (transactions !== undefined && transactions.identity === identity) {
          return { records: [...transactions.records], lastSeq: transactions.lastSeq };
        }
        const values = [...(await load())].sort((left, right) => left.placedAt - right.placedAt);
        const records: Array<Record<string, unknown>> = [];
        let seq = 0;
        for (const row of values) {
          const basis = row.reason;
          const exitPlan = row.exitPlan;
          const rowAccountId = row.accountId ?? accountId;
          const filledAt = row.filledAt ?? row.updatedAt;
          const price = row.type === 'market' ? row.filledQty === 0 ? undefined : Math.abs(row.filledNotional / row.filledQty) : row.limitPrice;
          const entryType = row.entryType ?? (row.trailingPercent === undefined
            ? (row.triggerPrice === undefined ? (row.type === 'market' ? 'market' : 'limit') : (row.type === 'market' ? 'stop-market' : 'stop-limit'))
            : 'trailing-stop');
          const conditional = entryType !== 'limit' && entryType !== 'market' && entryType !== 'notional';
          const takeProfit = entryType.startsWith('take-profit');
          const intent = {
            clientOrderId: row.clientOrderId,
            executorSessionId,
            ...(rowAccountId === undefined ? {} : { accountId: rowAccountId }),
            ...(row.instrument.ticker === '' ? {} : { instrument: row.instrument }),
            side: row.side,
            type: row.type,
            qty: Math.abs(row.qty),
            ...(row.reduceOnly === true ? { reduceOnly: true } : {}),
            ...(row.type === 'market' ? { referencePrice: price ?? 0 } : { limitPrice: price ?? 0 }),
            ...(row.triggerPrice === undefined ? {} : { stopPrice: row.triggerPrice }),
            ...(conditional ? { stopKind: takeProfit ? 'take-profit' as const : 'stop' as const } : {}),
            ...(row.timeInForce === undefined ? {} : { timeInForce: row.timeInForce as 'GTC' | 'IOC' | 'FOK' }),
            ...(row.postOnly === true ? { postOnly: true } : {}),
            ...(row.trailingPercent === undefined ? {} : { trailingStop: { percent: row.trailingPercent, ...(row.trailingActivation === undefined ? {} : { activationPrice: row.trailingActivation }) } }),
            basis,
            ...(exitPlan === undefined ? {} : { exitPlan }),
            status: statusCode(row.status),
            statusAt: row.updatedAt,
          };
          seq += 1;
          records.push({ type: 'intent', seq, at: row.placedAt, executorSessionId, intent });
          if (row.filledQty !== 0) {
            seq += 1;
            records.push({
              type: 'fill', seq, at: filledAt, executorSessionId,
              fill: {
                clientOrderId: row.clientOrderId,
                ...(rowAccountId === undefined ? {} : { accountId: rowAccountId }),
                ...(row.venueOrderId === undefined ? {} : { venueOrderId: row.venueOrderId }),
                ...(row.instrument.ticker === '' ? {} : { instrument: row.instrument }),
                side: row.side,
                qty: Math.abs(row.filledQty),
                price: row.filledAvgPrice ?? Math.abs(row.filledNotional / row.filledQty),
                // 成交额在 CSV 里按人读的两位小数存;合成 fill 用 数量×成交价 回到精确值。
                notional: Math.abs(row.filledQty) * (row.filledAvgPrice ?? Math.abs(row.filledNotional / row.filledQty)),
                ...(row.fee === undefined ? {} : { feeNotional: row.fee }),
                at: filledAt,
              },
            });
          }
          if ((row.status === STATUS.pending || row.status === STATUS.partial)
            && (row.type === 'limit' || row.entryType !== undefined)) {
            seq += 1;
            records.push({
              type: 'order-accepted', seq, at: row.updatedAt, executorSessionId,
              intent,
              order: {
                resting: true,
                clientOrderId: row.clientOrderId,
                ...(rowAccountId === undefined ? {} : { accountId: rowAccountId }),
                ...(row.venueOrderId === undefined ? {} : { venueOrderId: row.venueOrderId }),
                ...(row.instrument.ticker === '' ? {} : { instrument: row.instrument }),
                side: row.side,
                type: row.type,
                entryType,
                qty: Math.abs(row.qty),
                price: row.limitPrice ?? row.triggerPrice ?? (row.filledQty === 0 ? 0 : Math.abs(row.filledNotional / row.filledQty)),
                ...(row.triggerPrice === undefined ? {} : { triggerPrice: row.triggerPrice }),
                ...(row.timeInForce === undefined ? {} : { timeInForce: row.timeInForce as 'GTC' | 'IOC' | 'FOK' }),
                ...(row.postOnly === true ? { postOnly: true } : {}),
                ...(row.trailingPercent === undefined ? {} : { trailingStop: { percent: row.trailingPercent, ...(row.trailingActivation === undefined ? {} : { activationPrice: row.trailingActivation }) } }),
                filledQty: Math.abs(row.filledQty),
                filledNotional: Math.abs(row.filledNotional),
                ...(row.fee === undefined ? {} : { feeNotional: row.fee }),
                createdAt: row.placedAt,
              },
            });
          }
          if (row.status === STATUS.unknown) {
            seq += 1;
            records.push({ type: 'order-unknown', seq, at: row.updatedAt, executorSessionId, intent });
          } else if (row.status === STATUS.canceled) {
            seq += 1;
            records.push({ type: 'order-closed', seq, at: row.updatedAt, executorSessionId, clientOrderId: row.clientOrderId, resolution: 'canceled', intent });
          } else if (row.status === STATUS.resolved) {
            seq += 1;
            records.push({ type: 'order-resolved', seq, at: row.updatedAt, executorSessionId, clientOrderId: row.clientOrderId, resolution: 'not-filled', intent });
          }
        }
        transactions = { identity, records, lastSeq: seq };
        return { records: [...records], lastSeq: seq };
      });
    },

    lastSeq() {
      return enqueue(async () => {
        return (await load()).reduce((sum, row) => sum + syntheticCount(row), 0);
      });
    },
  };
}
