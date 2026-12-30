import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Candidate, CandidateListItem, Position } from '../../shared/recruitment';

const calls: { table: string; op: string; args: unknown[] }[] = [];
const rows: Record<string, unknown[]> = {};
vi.mock('./supabase.js', () => ({
  db: () => ({
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      for (const op of ['select', 'contains', 'delete', 'in', 'eq', 'order', 'limit', 'gte', 'lt']) q[op] = (...args: unknown[]) => (calls.push({ table, op, args }), q);
      q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows[table] ?? [], error: null }).then(ok);
      return q;
    },
  }),
}));
vi.mock('./monitoring.js', () => ({ logError: vi.fn() }));

const { candidateForChat, candidatesForChat, documentsForChat, filtersOf, interviewPeriod, namedCandidates, seesRecruitment } = await import('./apexRecruitment');
const { forgetInChat } = await import('./recruitment');
const { INTRANET_TOOLS, intranetToolAllowed, runIntranetTool } = await import('./apexIntranet');

const NOW = new Date('2026-12-30T12:00:00Z');
const card = (over: Partial<CandidateListItem>): CandidateListItem => ({
  id: 'a', kind: 'application', source: 'join', fullName: 'Anna Testowa', email: 'anna@example.com', phone: '+48 600 000 000', positionId: 'ict', positionTitle: 'Junior ICT (Lublin)', appliedFor: null,
  status: 'new', rating: null, receivedAt: '2026-12-28T10:00:00Z', headline: 'Handlowiec w hurtowni.', summaryState: 'done', fileCount: 1, deleteAfter: null, applications: 1, lastReceivedAt: null,
  languages: ['angielski C1'], location: 'Lublin', yearsExperience: 4, searchText: 'Handlowiec w hurtowni.', futureConsent: false, ...over,
});
const position = (id: string, title: string): Position => ({ id, title, open: true, createdAt: '2026-12-01', closedAt: null, candidates: 1 });
const POSITIONS = [position('ict', 'Junior ICT (Lublin)'), position('log', 'Specjalista ds. logistyki')];
const ITEMS = [
  card({}),
  card({ id: 'b', fullName: 'Łukasz Próbny-Wzór', positionId: 'log', positionTitle: 'Specjalista ds. logistyki', languages: ['niemiecki B2'], location: 'Mielec', rating: 5, status: 'interview', receivedAt: '2026-11-01T10:00:00Z' }),
  card({ id: 'c', fullName: 'Anna Testowa-Nowa', positionId: null, positionTitle: null, status: 'rejected', rating: 1 }),
];
const person = (role: 'admin' | 'user', apps: string[]) => ({ id: 'p', name: 'Tom', email: 'tom@example.com', role, apps, department: 'Trade' });

describe('AI Assistant: Recruitment (30.12.2026)', () => {
  beforeEach(() => {
    calls.length = 0;
    vi.stubEnv('VITE_HUB_MODULES', 'recruitment,apex-chat');
  });

  it('answers only the people who open Recruitment, where the module is on', async () => {
    const names = INTRANET_TOOLS.map((t) => t.name).filter((n) => n.startsWith('recruitment_'));
    expect(names).toHaveLength(4);
    for (const name of names) {
      expect(intranetToolAllowed(name, person('user', ['apex-chat', 'recruitment']))).toBe(true);
      expect(intranetToolAllowed(name, person('user', ['apex-chat', 'recruitment-admin']))).toBe(true);
      expect(intranetToolAllowed(name, person('admin', []))).toBe(true);
      expect(intranetToolAllowed(name, person('user', ['apex-chat', 'contracts', 'employee-files', 'onboarding', 'sales']))).toBe(false);
      expect(intranetToolAllowed(name, null)).toBe(false);
      // The model asks for it anyway: nothing is read.
      const refused = await runIntranetTool(name, { name: 'Anna' }, person('user', ['apex-chat']));
      expect(refused).toMatchObject({ isError: true, text: expect.stringContaining('no access to Recruitment') });
    }
    expect(calls).toHaveLength(0);
    expect(seesRecruitment(person('admin', []), 'news')).toBe(false);
  });

  it('counts and lists with the filters of the list, without contact details', () => {
    const active = candidatesForChat(ITEMS, POSITIONS, {}, NOW);
    expect(active.data).toMatchObject({ total: 2, byStatus: { New: 1, Interview: 1 }, notRated: 1 });
    expect(active.candidates).toEqual(['a', 'b']);
    expect(JSON.stringify(active.data)).not.toMatch(/example\.com|600 000/);
    expect(candidatesForChat(ITEMS, POSITIONS, { languages: [{ name: 'niemiecki', level: 'B1' }], area: 'rzeszow' }, NOW).candidates).toEqual(['b']);
    expect(candidatesForChat(ITEMS, POSITIONS, { days: 7 }, NOW).candidates).toEqual(['a']);
    expect(candidatesForChat(ITEMS, POSITIONS, { position: 'LOGISTYKI', rating: 'yes' }, NOW).candidates).toEqual(['b']);
    expect(candidatesForChat(ITEMS, POSITIONS, { position: 'none', status: 'all' }, NOW).candidates).toEqual(['c']);
    // The numbers count everyone, also beyond the cards shown.
    expect(candidatesForChat(ITEMS, POSITIONS, { status: 'all', limit: 1 }, NOW)).toMatchObject({ data: { total: 3 }, candidates: ['a'] });
    // An unknown position is said, not answered with everyone.
    expect(candidatesForChat(ITEMS, POSITIONS, { position: 'astronaut' }, NOW)).toMatchObject({ candidates: [], data: { note: expect.stringContaining('astronaut') } });
  });

  it('finds words in the full text of the CV and the application, and says where', () => {
    const documents = new Map([
      ['a', [{ name: 'cv.pdf', text: 'Doświadczenie\nObsługa systemu SAP i WMS w magazynie' }]],
      ['b', [{ name: 'the application', text: 'Me desaparecido. Prawo jazdy kat. B' }]],
    ]);
    const sap = candidatesForChat(ITEMS, POSITIONS, { query: 'sap handlowiec' }, NOW, documents);
    expect(sap.candidates).toEqual(['a']);
    expect(sap.data).toMatchObject({ onlyInDocuments: 1, candidates: [{ id: 'a', foundIn: [{ file: 'cv.pdf', text: expect.stringContaining('systemu SAP') }] }] });
    expect(candidatesForChat(ITEMS, POSITIONS, { query: 'magazyn' }, NOW, documents).candidates).toEqual(['a']);
    expect(candidatesForChat(ITEMS, POSITIONS, { query: 'SAP python' }, NOW, documents).candidates).toEqual([]);
    // Found on the card: no piece of a document.
    expect(candidatesForChat(ITEMS, POSITIONS, { query: 'lublin' }, NOW, documents).data).not.toHaveProperty('onlyInDocuments');
  });

  it('gives the documents within a limit and says what could not be read', () => {
    const file = (name: string, text: string | null, state: 'done' | 'none' | 'pending') => ({ candidateId: 'a', name, text, state });
    const d = documentsForChat('Dzień dobry', [file('old.doc', null, 'none'), file('long.pdf', 'x'.repeat(40_000), 'done'), file('new.pdf', 'SAP', 'done')]) as { applicationText: string; documents: { file: string; text?: string; note?: string }[] };
    expect(d.applicationText).toBe('Dzień dobry');
    expect(d.documents.map((x) => x.file)).toEqual(['new.pdf', 'long.pdf', 'old.doc']);
    expect(d.documents[1].text!.length).toBeLessThan(30_100);
    expect(d.documents[2].note).toContain('no text');
  });

  it('leaves out arguments it does not know', () => {
    expect(filtersOf({ status: 'drop', languages: 'x', area: 'moon', rating: 9, days: 'week', only: ['cv', 'x'] })).toMatchObject({ status: 'active', languages: [], area: null, rating: null, days: null, flags: ['cv'] });
  });

  it('finds a person by name, an exact one first', () => {
    expect(namedCandidates(ITEMS, 'lukasz probny').map((c) => c.id)).toEqual(['b']);
    expect(namedCandidates(ITEMS, 'Testowa-Nowa').map((c) => c.id)).toEqual(['c']);
    expect(namedCandidates(ITEMS, 'test').map((c) => c.id)).toEqual(['a', 'c']);
    expect(namedCandidates(ITEMS, 'handlowiec')).toEqual([]);
  });

  it('gives the card with notes, interviews and history, without who opened the files', () => {
    const c: Candidate = {
      ...card({ rating: 3 }), mailFrom: null, mailSubject: null, message: null, summary: null, closedAt: null, files: [], messages: [], duplicates: [],
      notes: [{ id: 'n', author: 'Ewa', body: 'Dobra rozmowa', createdAt: '2026-12-29T10:00:00Z' }],
      events: [
        { id: '1', action: 'file_opened', details: { file: 'cv.pdf' }, actor: 'Ewa', createdAt: '2026-12-29T10:00:00Z' },
        { id: '2', action: 'status', details: { to: 'interview' }, actor: 'Ewa', createdAt: '2026-12-29T11:00:00Z' },
      ],
      interviews: [{ id: 'i', startsAt: '2026-12-29T09:00:00Z', endsAt: '2026-12-29T10:00:00Z', mode: 'online', officeId: null, place: null, meetingUrl: null, status: 'scheduled', createdBy: null, inCalendar: false, candidateAnswer: 'confirmed', candidateNote: null, candidateAnsweredAt: null, people: [{ id: 'p', name: 'Ewa', response: null, rating: 5, note: null, ratedAt: null }, { id: 'q', name: 'Jan', response: null, rating: null, note: null, ratedAt: null }] }],
    };
    expect(candidateForChat(c, NOW)).toMatchObject({
      link: '/recruitment/a', rating: 'Maybe', email: 'anna@example.com', notes: [{ by: 'Ewa' }],
      history: [{ what: 'status', to: 'Interview' }],
      interviews: [{ date: '29.12.2026', time: '10:00–11:00', state: 'over', candidateAnswer: 'confirmed', team: [{ rating: 'Yes' }, { rating: 'not given yet' }] }],
    });
  });

  it('takes a sensible period of interviews', () => {
    expect(interviewPeriod({}, '2026-12-30')).toEqual({ from: '2026-12-30', to: '2027-01-13' });
    expect(interviewPeriod({ from: '2026-12-01', to: '2026-12-05' }, '2026-12-30')).toEqual({ from: '2026-12-01', to: '2026-12-05' });
    expect(interviewPeriod({ to: '2026-12-20' }, '2026-12-30')).toEqual({ from: '2026-12-06', to: '2026-12-20' });
    expect(interviewPeriod({ from: 'soon', to: '2099-01-01' }, '2026-12-30')).toEqual({ from: '2026-12-30', to: '2027-12-31' });
  });

  it('deletes the conversations that show a deleted candidate, with their reviews', async () => {
    rows.apex_messages = [{ conversation_id: 'x' }, { conversation_id: 'x' }];
    await forgetInChat('a');
    expect(calls).toContainEqual({ table: 'apex_messages', op: 'contains', args: ['sources', '[{"candidates":["a"]}]'] });
    const deletes = calls.filter((c) => c.op === 'in').map((c) => [c.table, ...c.args]);
    expect(deletes).toEqual([['apex_reviews', 'conversation_id', ['x']], ['apex_conversations', 'id', ['x']]]);
  });
});
