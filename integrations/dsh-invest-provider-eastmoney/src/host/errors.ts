/**
 * 本包的带分类失败。
 *
 * 核心**不导出** `FeedError` 的值（子插件不能 value-import 核心），所以这里给一个
 * 结构相同的类：`name` / `code` 与核心一致，核心的 `datasetErrorOf` 按 `.code` 认，
 * `classifyError` 再把它显式交给宿主。
 *
 * 单独成模块而不是留在 `datasets.ts`：`trends.ts` 也要抛它，留在一起会形成
 * `datasets → trends → datasets` 的循环。
 *
 * @module dsh-invest-provider-eastmoney/host/errors
 */

/** 本包认识的失败码；与核心 `FeedError` 的码同名同义。 */
export type DatasetFailureCode = 'rate-limited' | 'upstream-error' | 'bad-args' | 'not-covered';

/** 带分类的失败。 */
export class FeedError extends Error {
  readonly code: DatasetFailureCode;

  /** 非 2xx 时的 HTTP 状态；网络层失败时没有。 */
  readonly status?: number;

  /** 网络层失败（连接/超时/代理）。只有这种失败值得换镜像主机重试。 */
  readonly transport: boolean;

  constructor(
    code: DatasetFailureCode,
    message: string,
    options: { readonly status?: number; readonly transport?: boolean } = {},
  ) {
    super(message);
    this.name = 'FeedError';
    this.code = code;
    this.transport = options.transport === true;
    if (options.status !== undefined) this.status = options.status;
  }
}

/** classifyError 只交核心认识的三分类；`bad-args` 交给结构化分类。 */
export function classifyFeedError(error: unknown): 'rate-limited' | 'upstream-error' | 'not-covered' | undefined {
  if (!(error instanceof FeedError)) return undefined;
  return error.code === 'bad-args' ? undefined : error.code;
}
