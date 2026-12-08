// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** dataset 汇总：领域文件各自声明端点，这里统一生成 provider。 */

import type { DatasetProvider } from 'dsh-invest';
import { createDatasets, type DatasetOptions, type JsonDatasetSpec } from './factory.ts';
import { companyDatasets } from './company.ts';
import { financialsDatasets } from './financials.ts';
import { filingsDatasets } from './filings.ts';
import { fundsDatasets } from './funds.ts';
import { macroDatasets } from './macro.ts';
import { marketDatasets } from './market.ts';
import { microstructureDatasets } from './microstructure.ts';
import { newsDatasets } from './news.ts';
import { ownershipDatasets } from './ownership.ts';

/** 当前接线的 dataset 声明。 */
export function datasetSpecs(): readonly JsonDatasetSpec[] {
  return [
    ...marketDatasets(),
    ...newsDatasets(),
    ...companyDatasets(),
    ...financialsDatasets(),
    ...fundsDatasets(),
    ...microstructureDatasets(),
    ...macroDatasets(),
    ...filingsDatasets(),
    ...ownershipDatasets(),
  ];
}

/**
 * 造 dataset 面。
 * @param options - 认证、令牌闸与 origin。
 * @returns dataset provider 列表。
 */
export function finnhubDatasets(options: DatasetOptions): readonly DatasetProvider[] {
  return createDatasets(datasetSpecs(), options);
}
