import { describe, expect, it } from 'vitest';
import { arrange, cleanLayout, defaultLayout, HOME_WIDGETS, moveBy, moveNextTo, resolveLayout, type HomeWidgetId, type Placed } from './homeLayout';

const ALL = HOME_WIDGETS.map((w) => w.id);
const ids = (shown: Placed[]) => shown.map((p) => p.id);
const drawn = (shown: Placed[]) => arrange(shown).map((b) => [ids(b.left), ids(b.right)]);

describe('home page layout', () => {
  it('has Contracts and Deliveries beside the leaderboard as usual, and full widgets for a trader', () => {
    expect(drawn(defaultLayout(ALL).shown).slice(-3)).toEqual([[['contracts', 'deliveries'], ['leaderboard']], [['recruitment'], []], [['calendar'], []]]);
    expect(defaultLayout(['news', 'deliveries', 'leaderboard']).shown.every((p) => p.size === 'full')).toBe(true);
  });

  it('keeps removed widgets away, but shows new ones beside their usual neighbour', () => {
    const saved = { shown: [{ id: 'calendar', size: 'full' }, { id: 'news', size: 'full' }] as Placed[], hidden: ['contest'] as HomeWidgetId[] };
    const now = resolveLayout(saved, ['news', 'results', 'contest', 'calendar']);
    expect(ids(now.shown)).toEqual(['calendar', 'news', 'results']);
    expect(now.hidden).toEqual(['contest']);
  });

  it('never shows a widget the person may not see', () => {
    const now = resolveLayout({ shown: [{ id: 'contracts', size: 'full' }], hidden: ['deliveries'] }, ['news']);
    expect(now).toEqual({ shown: [{ id: 'news', size: 'full' }], hidden: [] });
  });

  it('cleans what the browser sends', () => {
    expect(cleanLayout(null)).toBeNull();
    expect(cleanLayout({ shown: 'x', hidden: [] })).toBeNull();
    expect(cleanLayout({ shown: [{ id: 'news', size: 'narrow' }, { id: 'news' }, { id: 'nope' }, null], hidden: ['news', 'calendar', 5] })).toEqual({
      shown: [{ id: 'news', size: 'full' }],
      hidden: ['calendar'],
    });
  });

  it('moves by steps that change the page, and stops at the ends', () => {
    const { shown } = defaultLayout(['contracts', 'deliveries', 'leaderboard', 'calendar']);
    // One place up in the list the leaderboard would look the same; the step goes on until it stands on the left.
    expect(ids(moveBy(shown, 'leaderboard', -1, true))).toEqual(['leaderboard', 'contracts', 'deliveries', 'calendar']);
    expect(ids(moveBy(shown, 'leaderboard', -1, false))).toEqual(['contracts', 'leaderboard', 'deliveries', 'calendar']);
    expect(moveBy(shown, 'contracts', -1, true)).toBe(shown);
    expect(moveBy(shown, 'calendar', 1, false)).toBe(shown);
  });

  it('moves next to another widget', () => {
    const { shown } = defaultLayout(['door-codes', 'news', 'calendar']);
    expect(ids(moveNextTo(shown, 'door-codes', 'calendar', true))).toEqual(['news', 'calendar', 'door-codes']);
    expect(ids(moveNextTo(shown, 'calendar', 'door-codes', false))).toEqual(['calendar', 'door-codes', 'news']);
  });
});
