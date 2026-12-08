// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 表格宽度:列宽之和不足时由名称列吸收,不能把空白留在右侧。
 */
import { describe, expect, it } from 'vitest';
import { stretchColumnsToWidth } from '../../src/client/components/grid-table.tsx';
import type { ResolvedColumn } from '../../src/client/columns.ts';

function column(id: string, width: number): ResolvedColumn {
  return { contribution: { id }, width, visible: true } as unknown as ResolvedColumn;
}

describe('stretchColumnsToWidth', () => {
  it('差额均分给所有列,不再全给名称列', () => {
    const columns = [column('dsh-invest-watchlist:name', 152), column('dsh-invest-watchlist:price', 92)];
    const stretched = stretchColumnsToWidth(columns, 400);
    expect(stretched[0]?.width).toBe(230);
    expect(stretched[1]?.width).toBe(170);
    expect(stretched.reduce((sum, one) => sum + one.width, 0)).toBe(400);
  });

  it('没有名称列时同样均分', () => {
    const stretched = stretchColumnsToWidth([column('price', 92), column('status', 56)], 200);
    expect(stretched[0]?.width).toBe(118);
    expect(stretched[1]?.width).toBe(82);
  });

  it('窄面板不压缩,继续横向滚动', () => {
    const columns = [column('name', 152), column('price', 92)];
    expect(stretchColumnsToWidth(columns, 100)).toBe(columns);
  });
});
