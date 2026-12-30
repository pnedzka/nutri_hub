import { describe, expect, it } from 'vitest';
import { LINES, TEAM_STAGES, TRADER_STAGES, share, shuffled, stageAt } from './writingProgress';

describe('progress of a report', () => {
  it('only grows and never reaches 100% before the answer', () => {
    let last = -1;
    for (let ms = 0; ms <= 300_000; ms += 1_000) {
      const now = share(ms, 60_000);
      expect(now).toBeGreaterThan(last);
      expect(now).toBeLessThan(1);
      last = now;
    }
    expect(share(60_000, 60_000)).toBeCloseTo(0.9);
  });

  it('goes through every part of the report in order', () => {
    for (const stages of [TRADER_STAGES, TEAM_STAGES]) {
      expect(stageAt(stages, 0)).toBe(0);
      expect(stages.map((s) => stageAt(stages, s.until - 0.01))).toEqual(stages.map((_, i) => i));
      expect(stageAt(stages, 1)).toBe(stages.length - 1);
    }
  });

  it('shuffles the lines without losing any', () => {
    expect(shuffled(LINES).sort()).toEqual([...LINES].sort());
    expect(new Set(LINES).size).toBe(LINES.length);
  });
});
