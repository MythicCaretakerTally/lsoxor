// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `ctx.investReads` 的宿主实现：把 dataset reader 与 detail service 折成同一份
 * 只读结果。
 *
 * 这里**不解析 instrument 串**：调用方给的是 `venue/ticker/market` 结构，核心
 * 原样交给既有 resolver。它也不缓存（reader/service 各自有缓存），只做归一化与
 * 错误折平。
 *
 * @module dsh-invest/host/invest/reads
 */

import { describeError } from '../../shared/errors.ts';
import type {
  InvestReadDetailQuery,
  InvestReadDetailSection,
  InvestReadOptions,
  InvestReadResult,
  InvestReadsService,
} from '../../shared/invest/reads.ts';
import type { DetailResponse, DetailSection } from '../../shared/detail.ts';
import type { DatasetProvider } from '../../shared/invest/dataset.ts';
import type { DatasetReader } from './datasets/read.ts';
import type { DetailService } from '../detail/service.ts';
import type { WorkspaceHints } from '../workspace.ts';

/** 构造参数。 */
export interface InvestReadsDeps {
  readonly reader: Pick<DatasetReader, 'read'>;
  readonly datasetOf: (id: string) => DatasetProvider | undefined;
  /** 详情读取编排；缺席时 `detail` 一律回 unavailable。 */
  readonly detail?: Pick<DetailService, 'read'>;
  /** 这个部署有没有覆盖某个 section（按注册表投影答，不按标的）。 */
  readonly hasDetail?: (section: DetailSection) => boolean;
}

/** 详情读取默认每页条数。 */
const DETAIL_LIMIT = 20;

/** 把详情响应折成只读结果。 */
function fromDetail(response: DetailResponse<unknown>): InvestReadResult<unknown> {
  if (response.ok) {
    return {
      ok: true,
      data: response.data,
      ...(typeof response.asOf === 'number' ? { asOf: response.asOf } : {}),
      ...(response.stale === true ? { stale: true } : {}),
    };
  }
  return {
    ok: false,
    code: response.code,
    message: response.message,
    ...(response.retryable === false ? { retryable: false } : {}),
  };
}

/**
 * 造只读取数面。
 * @param deps - reader、dataset 查找与 detail 编排。
 * @returns 服务。
 */
export function createInvestReads(deps: InvestReadsDeps): InvestReadsService {
  return {
    async dataset(id, params, options) {
      const provider = deps.datasetOf(id);
      if (provider === undefined) {
        return { ok: false, code: 'not-covered', message: `dataset ${id} 未注册`, retryable: false };
      }
      try {
        const result = await deps.reader.read(
          provider,
          params ?? {},
          {
            ...(options?.workspace === undefined ? {} : { workspace: options.workspace }),
            ...(options?.signal === undefined ? {} : { signal: options.signal }),
          },
        );
        if (result.ok) {
          return {
            ok: true,
            data: result.data,
            asOf: result.asOf,
            ...(result.stale === true ? { stale: true } : {}),
          };
        }
        return {
          ok: false,
          code: result.error.code,
          message: result.error.message,
          ...(result.error.retryable === false ? { retryable: false } : {}),
        };
      } catch (error) {
        return { ok: false, code: 'upstream-error', message: describeError(error) };
      }
    },

    async detail(section: InvestReadDetailSection, query: InvestReadDetailQuery, options: InvestReadOptions) {
      if (deps.detail === undefined) {
        return { ok: false, code: 'unavailable', message: '详情读取面未就绪' };
      }
      const hints: WorkspaceHints = options?.workspace === undefined ? {} : { workspace: options.workspace };
      try {
        const response = await deps.detail.read(
          section,
          {
            venue: query.venue,
            ticker: query.ticker,
            ...(query.market === undefined ? {} : { market: query.market }),
            ...(query.assetClass === undefined ? {} : { assetClass: query.assetClass }),
            ...(query.family === undefined ? {} : { family: query.family }),
            locale: query.locale ?? 'zh',
            limit: query.limit ?? DETAIL_LIMIT,
            ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
          },
          hints,
        );
        return fromDetail(response);
      } catch (error) {
        return { ok: false, code: 'upstream-error', message: describeError(error) };
      }
    },

    hasDataset(id) {
      return deps.datasetOf(id) !== undefined;
    },

    hasDetail(section) {
      return deps.hasDetail?.(section) ?? deps.detail !== undefined;
    },
  };
}
