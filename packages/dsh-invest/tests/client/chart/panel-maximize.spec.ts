/**
 * 侧栏面板的头部按钮：最大化由描述符的 `maximizable` 开启。
 *
 * Vela 只在声明了它的面板上画那颗按钮（`SidePanel` 构造时 `opts.maximizable`），
 * 所以这里钉住「每个面板都声明了」，而不是去断言 Vela 自己的 DOM。
 *
 * @module tests/client/chart/panel-maximize
 */

import { describe, expect, it } from 'vitest';
import { sidePanels } from '@luxalgo/vela/plugin';
import { installVelaExtensions, VELA_PANELS } from '../../../src/client/chart/extensions.ts';
import { chartContributionRegistry } from '../../../src/client/chart/contributions/registry.ts';
import {
  PREDICTION_PANEL_CONTRIBUTION_ID,
} from '../../../src/client/chart/prediction-panel.ts';
import type { ChartPanelContribution } from '../../../src/shared/chart-contributions/types.ts';

function boundPanel(id: string): { readonly maximizable?: boolean } | undefined {
  return sidePanels().find((panel) => panel.id === id);
}

function contributionOf(id: string): ChartPanelContribution | undefined {
  return chartContributionRegistry.list('panel').find(
    (panel): panel is ChartPanelContribution => (panel as ChartPanelContribution).id === id,
  );
}

describe('侧栏面板的最大化按钮', () => {
  it('核心直接登记的面板都带 maximizable', () => {
    installVelaExtensions();
    const ids = [VELA_PANELS.orders, VELA_PANELS.overlay, VELA_PANELS.pine, VELA_PANELS.detail];
    for (const id of ids) {
      expect(boundPanel(id)?.maximizable ?? false).toBe(true);
    }
  });

  it('走贡献面的面板(自选/预测市场)也带 maximizable', () => {
    installVelaExtensions();
    for (const id of ['dsh-invest:watchlist', PREDICTION_PANEL_CONTRIBUTION_ID]) {
      const contribution = contributionOf(id);
      expect(contribution, `面板贡献 ${id} 没有登记`).toBeDefined();
      expect(contribution?.maximizable ?? false).toBe(true);
    }
  });
});
