import { describe, expect, it } from 'vitest';
import { axisEur, niceMax } from './chartScale';

describe('the money axis of the Sales performance charts', () => {
  it('prints every quarter of the axis exactly, without repeating a tick', () => {
    for (const top of [0, 800, 4200, 9000, 12000, 180000, 240000, 1400000]) {
      const max = niceMax(top);
      const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => axisEur(f * max));
      expect(new Set(ticks).size, `${top}: ${ticks.join(' ')}`).toBe(5);
    }
    expect([0, 2500, 5000, 7500, 10000].map(axisEur)).toEqual(['0', '2.5k', '5k', '7.5k', '10k']);
    expect([1250, 50000, 125000, 1500000].map(axisEur)).toEqual(['1.25k', '50k', '125k', '1.5M']);
  });
});
