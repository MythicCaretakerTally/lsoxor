// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { mountPredictionLegend, renderPredictionLegend } from '../../../src/client/chart/prediction-legend.ts';

describe('predictionLegend', () => {
  it('列出每个 outcome 的价格并标出当前项', () => {
    const cell = document.createElement('div');
    document.body.append(cell);
    const root = mountPredictionLegend(cell);
    renderPredictionLegend(root, {
      venue: 'POLYMARKET',
      ticker: '561974.1',
      question: 'Will Vance win?',
      locale: 'en',
      outcomes: [
        { ticker: '561974.1', label: 'No', price: 0.62, selected: true, color: '#f59e0b' },
        { ticker: '561974', label: 'Yes', price: 0.38, selected: false, color: '#8b5cf6' },
      ],
    });
    expect(root.textContent).toContain('POLYMARKET · 561974.1');
    expect(root.textContent).toContain('No0.62');
    expect(root.textContent).toContain('Yes0.38');
    expect(root.querySelector('[aria-current="true"]')?.getAttribute('data-ticker')).toBe('561974.1');
    expect(root.getAttribute('role')).toBe('list');
    expect(root.getAttribute('aria-label')).toContain('Will Vance win?');
    expect(root.querySelector('[data-testid="prediction-legend-overlay"]')).not.toBeNull();
  });
});
