// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 核心侧栏面板的运行时可见性。
 *
 * Vela 的面板描述符没有 `when`；核心只能按条件登记/撤销整块面板。这里钉住
 * 「撤销后按钮真的离开面板条、重新显示后回来」以及幂等。
 *
 * @module tests/client/chart/panel-visibility
 */

import { describe, expect, it } from 'vitest';
import { sidePanels } from '@luxalgo/vela/plugin';
import {
  installVelaExtensions,
  setVelaPanelVisible,
  VELA_PANELS,
} from '../../../src/client/chart/extensions.ts';

function panelIds(): string[] {
  return sidePanels().map((one) => one.id);
}

describe('核心面板可见性', () => {
  it('没有脚本引擎时 Pine 面板不登记；重新显示后回到面板条', () => {
    installVelaExtensions({ scripts: false });
    expect(panelIds()).not.toContain(VELA_PANELS.pine);
    expect(panelIds()).toContain(VELA_PANELS.orders);

    expect(setVelaPanelVisible(VELA_PANELS.pine, true)).toBe(true);
    expect(panelIds()).toContain(VELA_PANELS.pine);
    expect(setVelaPanelVisible(VELA_PANELS.pine, true)).toBe(false);

    expect(setVelaPanelVisible(VELA_PANELS.pine, false)).toBe(true);
    expect(panelIds()).not.toContain(VELA_PANELS.pine);
  });
});
