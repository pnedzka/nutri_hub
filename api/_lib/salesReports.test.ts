import { beforeEach, describe, expect, it, vi } from 'vitest';

// The generator with a fake Claude and a fake central database (made-up content: the repo is public).

const create = vi.fn();
const rpc = vi.fn();

vi.mock('@anthropic-ai/sdk', () => {
  class APIError extends Error {
    status?: number;
  }
  class AuthenticationError extends APIError {}
  class PermissionDeniedError extends APIError {}
  class Anthropic {
    static APIError = APIError;
    static AuthenticationError = AuthenticationError;
    static PermissionDeniedError = PermissionDeniedError;
    beta = { messages: { create } };
  }
  return { default: Anthropic };
});
vi.mock('./central.js', () => ({ centralDb: () => ({ schema: () => ({ rpc }) }) }));
vi.mock('./monitoring.js', () => ({ logError: vi.fn() }));

const { generateReport, generateMonth } = await import('./salesReports');

const answer = (value: unknown, stop = 'end_turn') => ({ stop_reason: stop, content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }] });
const TRADER_TEXT = { rating: 'Dobry miesiąc.', summary: { contracts: 'a', customers: 'b', market: 'c', emails: 'd', risks: 'e' }, contractNotes: [], emailNotes: '', apexNotes: '', pipeline: [], lost: [], risks: [], recommendations: ['Krok.'] };

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = 'test';
  create.mockReset();
  rpc.mockReset();
  rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
    if (fn === 'sales_report_facts') return { data: { period: {}, trader: { fullName: 'Alice Alpha' } }, error: null };
    if (fn === 'sales_report_team_facts') return { data: { period: {}, traders: [] }, error: null };
    if (fn === 'sales_reports') return { data: { month: args.p_month, months: [], reports: [], traders: [{ employeeId: 1, fullName: 'A' }, { employeeId: 2, fullName: 'B' }] }, error: null };
    if (fn === 'sales_report_save') return { data: { id: 1, report: args.p_report, employeeId: args.p_employee_id }, error: null };
    return { data: null, error: null };
  });
});

describe('generateReport', () => {
  it('saves the facts and the checked text', async () => {
    create.mockResolvedValue(answer({ ...TRADER_TEXT, extra: 'dropped' }));
    const saved = await generateReport('2026-11-01', 1, 'board@example.com');
    const save = rpc.mock.calls.find((c) => c[0] === 'sales_report_save')![1];
    expect(save.p_month).toBe('2026-11-01');
    expect(save.p_metrics.trader.fullName).toBe('Alice Alpha');
    expect(save.p_report).not.toHaveProperty('extra');
    expect(saved.report).toMatchObject({ rating: 'Dobry miesiąc.' });
    const request = create.mock.calls[0][0];
    expect(request.output_config.format.type).toBe('json_schema');
    expect(request.messages[0].content).toContain('listopad 2026');
  });

  it('adds the customer inquiries of the case history to the facts: the month, and the lists of the last 90 days', async () => {
    const stats = { inquiries: 4, fromForms: 1, replied: 3, offers: 2, contracts: 1, medianReplyH: 5, medianOfferH: 9, open: 1, waitingOnUs: 1, closed: 2 };
    const facts = rpc.getMockImplementation()!;
    rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
      if (fn === 'sales_report_facts') return { data: { period: { month: '2026-11-01', from: '2026-11-01', to: '2026-11-30', complete: true }, trader: { fullName: 'Alice Alpha' } }, error: null };
      if (fn === 'sales_inquiries') {
        const month = args.p_from === '2026-11-01';
        return {
          data: {
            dataSince: '2026-10-20',
            team: stats,
            unassigned: 2,
            traders: [{ ...stats, employeeId: 2, fullName: 'Bob Beta', reasons: {} }, { ...stats, employeeId: 1, fullName: 'Alice Alpha', reasons: { price: 1 } }],
            waiting: month ? [] : [{ customer: 'Sample Nutrition', product: 'whey', openedAt: '2026-10-01T08:00:00Z', stage: 'no_reply', daysSinceLast: 40 }],
            lost: [],
          },
          error: null,
        };
      }
      return facts(fn, args);
    });
    create.mockResolvedValue(answer(TRADER_TEXT));
    await generateReport('2026-11-01', 1, 'board@example.com');
    const asked = rpc.mock.calls.filter((c) => c[0] === 'sales_inquiries').map((c) => c[1]);
    expect(asked).toEqual([
      { p_employee_id: 1, p_from: '2026-11-01', p_to: '2026-11-30' },
      { p_employee_id: 1, p_from: '2026-09-02', p_to: '2026-11-30' },
    ]);
    const saved = rpc.mock.calls.find((c) => c[0] === 'sales_report_save')![1].p_metrics.inquiries;
    expect(saved).toMatchObject({ unassigned: 2, listDays: 90, traders: [{ fullName: 'Alice Alpha', reasons: { price: 1 } }], waiting: [{ customer: 'Sample Nutrition' }] });
    expect(create.mock.calls[0][0].messages[0].content).toContain('"waitingOnUs":1');
    // Only the trader's own row: the report may go to the trader later.
    expect(saved.traders).toHaveLength(1);
  });

  it('still writes the report when the case history does not answer', async () => {
    const facts = rpc.getMockImplementation()!;
    rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
      if (fn === 'sales_report_facts') return { data: { period: { month: '2026-11-01', from: '2026-11-01', to: '2026-11-30', complete: true }, trader: { fullName: 'Alice Alpha' } }, error: null };
      if (fn === 'sales_inquiries') return { data: null, error: { code: 'PGRST202' } };
      return facts(fn, args);
    });
    create.mockResolvedValue(answer(TRADER_TEXT));
    await generateReport('2026-11-01', 1, 'board@example.com');
    expect(rpc.mock.calls.find((c) => c[0] === 'sales_report_save')![1].p_metrics.inquiries).toBeNull();
  });

  it('saves nothing when Claude stops early or answers in a wrong format', async () => {
    create.mockResolvedValueOnce(answer(TRADER_TEXT, 'max_tokens'));
    await expect(generateReport('2026-11-01', 1, 'x')).rejects.toThrow('could not write');
    create.mockResolvedValueOnce(answer('not json'));
    await expect(generateReport('2026-11-01', 1, 'x')).rejects.toThrow('wrong format');
    create.mockResolvedValueOnce(answer({ ...TRADER_TEXT, rating: '' }));
    await expect(generateReport('2026-11-01', 1, 'x')).rejects.toThrow('empty report');
    expect(rpc.mock.calls.some((c) => c[0] === 'sales_report_save')).toBe(false);
  });
});

describe('generateMonth', () => {
  it('writes every trader, then the team, and goes on after a failure', async () => {
    create.mockImplementation(async (req: { messages: { content: string }[] }) =>
      req.messages[0].content.startsWith('Raport zespołu') ? answer({ rating: 'Ok', intro: '', conclusions: [], opportunities: [], risks: [], recommendations: [] }) : answer(TRADER_TEXT),
    );
    rpc.mockImplementationOnce(async () => ({ data: { month: '2026-11-01', months: [], reports: [], traders: [{ employeeId: 1, fullName: 'A' }, { employeeId: 2, fullName: 'B' }] }, error: null }));
    const facts = rpc.getMockImplementation()!;
    let failedOnce = false;
    rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
      if (fn === 'sales_report_facts' && args.p_employee_id === 2 && !failedOnce) {
        failedOnce = true;
        return { data: null, error: { code: 'XX000' } };
      }
      return facts(fn, args);
    });
    const result = await generateMonth('2026-11-01', 'Monthly run');
    expect(result).toEqual({ written: 2, failed: 1 });
    const saves = rpc.mock.calls.filter((c) => c[0] === 'sales_report_save').map((c) => c[1].p_employee_id);
    expect(saves.at(-1)).toBeNull();
  });
});
