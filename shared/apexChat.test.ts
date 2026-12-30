import { describe, expect, it } from 'vitest';
import { cleanQuestion, conversationTitle, dailyLimit, DEFAULT_DAILY_LIMIT_USD, hiddenToday, suggestionsFor, teamStats, usageCost } from './apexChat';
import { parseAnswer } from './apexMarkdown';
import { APP_IDS, DEFAULT_APPS, isAvailable } from './access';
import { GROUPS, SHORT_NAMES } from './accessGroups';

describe('Your personal Nutri APEX', () => {
  it('suggests three questions for every screen, naming the client and product of a contract', () => {
    for (const path of ['/', '/contracts', '/contracts/deliveries', '/purchase', '/regulatory', '/apex', '/team', '/recruitment']) {
      expect(suggestionsFor(path)).toHaveLength(3);
    }
    // Administrators and readers of Sales performance get the sales history; others never see a question they may not ask.
    for (const path of ['/', '/apex', '/sales']) {
      expect(suggestionsFor(path, null, true)).toHaveLength(3);
      expect(suggestionsFor(path, null, true)[0].question).toContain('inquiry to a contract');
      expect(suggestionsFor(path).map((x) => x.question).join()).not.toContain('inquir');
    }
    const contract = suggestionsFor('/contracts/S-1', { label: 'Sales contract S-1 · Acme', client: 'Acme', product: 'L-citrulline' });
    expect(contract[0].question).toContain('Acme');
    expect(contract[0].question).toContain('L-citrulline');
    expect(suggestionsFor('/contracts/P-1', { label: 'x', client: null, product: 'Whey' })[0].question).toContain('Whey');
    const productCard = suggestionsFor('/regulatory/products/11', { label: 'Product card · NMN', client: null, product: 'NMN' });
    expect(productCard).toHaveLength(3);
    expect(productCard[0].question).toContain('reasons');
    expect(suggestionsFor('/recruitment/1', { label: 'Candidate · Anna Testowa' })[0].question).toContain('this candidate');
  });

  it('counts the cost of an answer from the tokens', () => {
    expect(usageCost('claude-haiku-5-5', { input_tokens: 1_000_000, output_tokens: 1_000_000 })).toBeCloseTo(0.6);
    expect(usageCost('claude-haiku-5-5', { cache_read_input_tokens: 1_000_000 })).toBeCloseTo(0.01);
    // An unknown model counts as the dearer one.
    expect(usageCost('something-else', { input_tokens: 1_000_000 })).toBeCloseTo(2);
    expect(usageCost('claude-haiku-5-5', { input_tokens: null, output_tokens: -5 })).toBe(0);
  });

  it('reads the daily limit, cleans questions and makes titles', () => {
    expect(dailyLimit(undefined)).toBe(DEFAULT_DAILY_LIMIT_USD);
    expect(dailyLimit('2')).toBe(2);
    expect(dailyLimit('nonsense')).toBe(DEFAULT_DAILY_LIMIT_USD);
    expect(cleanQuestion('   ')).toBeNull();
    expect(cleanQuestion(42)).toBeNull();
    expect(cleanQuestion('x'.repeat(5000))).toHaveLength(2000);
    expect(conversationTitle('Short\nsecond line')).toBe('Short');
    expect(conversationTitle('a'.repeat(100))).toHaveLength(78);
    expect(hiddenToday('2026-12-14', '2026-12-14')).toBe(true);
    expect(hiddenToday('2026-12-13', '2026-12-14')).toBe(false);
  });

  it('is a module of its own, ticked by hand and only where switched on', () => {
    expect(APP_IDS).toContain('apex-chat');
    expect(DEFAULT_APPS).toContain('apex-chat');
    expect(GROUPS.some((g) => g.ids.includes('apex-chat'))).toBe(true);
    expect(SHORT_NAMES['apex-chat']).toBeTruthy();
    expect(isAvailable('apex-chat', 'news,contracts')).toBe(false);
    expect(isAvailable('apex-chat', 'news,apex-chat')).toBe(true);
  });
});

describe('answers as text', () => {
  it('reads paragraphs, lists, tables and bold text', () => {
    const blocks = parseAnswer('## Acme\nThey buy **L-citrulline**.\n\n- one\n- two\n\n1. first\n2. second\n\n| Date | Price |\n|---|---|\n| 01.12.2026 | 12 EUR/kg |');
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'paragraph', 'list', 'list', 'table']);
    expect(blocks[1]).toEqual({ type: 'paragraph', lines: [[{ text: 'They buy ', bold: false }, { text: 'L-citrulline', bold: true }, { text: '.', bold: false }]] });
    expect(blocks[3]).toMatchObject({ ordered: true });
    expect(blocks[4]).toMatchObject({ type: 'table', rows: [[[{ text: '01.12.2026' }], [{ text: '12 EUR/kg' }]]] });
  });

  it('never keeps HTML as markup: it stays text', () => {
    const blocks = parseAnswer('<img src=x onerror=alert(1)>');
    expect(blocks).toEqual([{ type: 'paragraph', lines: [[{ text: '<img src=x onerror=alert(1)>', bold: false }]] }]);
  });
});

describe('AI Assistant: team history', () => {
  it('counts questions, cost and ratings per conversation', () => {
    const stats = teamStats([
      { conversation_id: 'a', role: 'user', rating: 0, cost_usd: 0 },
      { conversation_id: 'a', role: 'assistant', rating: -1, cost_usd: '0.0012' },
      { conversation_id: 'a', role: 'user', rating: 0, cost_usd: null },
      { conversation_id: 'a', role: 'assistant', rating: 1, cost_usd: 0.002 },
      { conversation_id: 'b', role: 'user', rating: 0, cost_usd: 0 },
    ]);
    expect(stats.get('a')).toEqual({ questions: 2, costUsd: 0.0032, thumbsUp: 1, thumbsDown: 1 });
    expect(stats.get('b')).toEqual({ questions: 1, costUsd: 0, thumbsUp: 0, thumbsDown: 0 });
  });
});
