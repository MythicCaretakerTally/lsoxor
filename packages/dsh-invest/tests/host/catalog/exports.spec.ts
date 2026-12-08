import { describe, expect, it } from 'vitest';
import {
  createCatalogArbiter,
  createCatalogSourceRegistry,
  deriveCatalogSlots,
} from '../../../src/host/catalog/index.ts';

describe('catalog barrel', () => {
  it('导出新模块', () => {
    expect(typeof deriveCatalogSlots).toBe('function');
    expect(typeof createCatalogSourceRegistry).toBe('function');
    expect(typeof createCatalogArbiter).toBe('function');
  });
});
