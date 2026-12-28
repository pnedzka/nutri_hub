import { describe, expect, it } from 'vitest';
import { cleanEquipment, cleanOnboarding, cleanTask, dueOn, filterEquipment, groupEquipment, manualStatuses, matchesEquipment, offsetLabel, progress, seesEquipment, seesOnboarding, sortEquipment, startStage, taskApplies, type Equipment } from './onboarding.ts';

describe('who opens Onboarding', () => {
  it('administrators, its permission and people who create accounts', () => {
    expect(seesOnboarding({ role: 'admin', apps: [] })).toBe(true);
    expect(seesOnboarding({ role: 'user', apps: ['onboarding'] })).toBe(true);
    expect(seesOnboarding({ role: 'user', apps: ['create-users'] })).toBe(true);
    expect(seesOnboarding({ role: 'user', apps: ['contracts', 'edit-users'] })).toBe(false);
  });
  it('and the register also with "Equipment" alone', () => {
    expect(seesOnboarding({ role: 'user', apps: ['equipment'] })).toBe(false);
    expect(['equipment', 'onboarding', 'create-users', 'contracts'].map((app) => seesEquipment({ role: 'user', apps: [app] }))).toEqual([true, true, true, false]);
  });
});

describe('due days', () => {
  it('count working days from the start date', () => {
    // Monday 11 January 2027.
    expect(dueOn('2027-01-11', 0)).toBe('2027-01-11');
    expect(dueOn('2027-01-11', -2)).toBe('2027-01-07');
    expect(dueOn('2027-01-11', 5)).toBe('2027-01-18');
    // Epiphany (Wednesday 6 January) is skipped.
    expect(dueOn('2027-01-07', -1)).toBe('2027-01-05');
  });
  it('are empty without a start date', () => expect(dueOn(null, -2)).toBeNull());
  it('read as words', () => {
    expect([offsetLabel(0), offsetLabel(-1), offsetLabel(3), offsetLabel(5), offsetLabel(12), offsetLabel(-22)]).toEqual(['W dniu startu', '1 dzień roboczy przed startem', '3 dni robocze po starcie', '5 dni roboczych po starcie', '12 dni roboczych po starcie', '22 dni robocze przed startem']);
  });
});

describe('which tasks a person gets', () => {
  const task = (scope: 'any' | 'equipment', departments: string[] = []) => ({ scope, departments });
  it('follows the equipment', () => {
    const mac = { laptop: 'mac' as const, department: 'Trade' };
    expect([task('any'), task('equipment')].map((t) => taskApplies(t, mac))).toEqual([true, true]);
    expect([task('any'), task('equipment')].map((t) => taskApplies(t, { laptop: 'none', department: null }))).toEqual([true, false]);
  });
  it('follows the department, whatever the letters', () => {
    expect(taskApplies(task('any', ['Trade']), { laptop: 'mac', department: ' trade' })).toBe(true);
    expect(taskApplies(task('any', ['Trade']), { laptop: 'mac', department: null })).toBe(false);
  });
});

describe('what is saved', () => {
  it('equipment needs a type and a model; empty codes are null', () => {
    expect(cleanEquipment({ type: 'phone', model: ' iPhone 15 ', code: ' ', serial: 'X1' })).toEqual({ type: 'phone', model: 'iPhone 15', code: null, serial: 'X1', notes: null });
    expect(() => cleanEquipment({ type: 'phone', model: '' })).toThrow('Enter the model.');
    expect(() => cleanEquipment({ type: 'car', model: 'x' })).toThrow('Choose what it is.');
  });
  it('a task needs a whole number of days', () => {
    const task = { stage: 'laptop', title: 'Install Office', scope: 'any', offsetDays: '-1', departments: ['Trade', 'Trade', ''] };
    expect(cleanTask(task)).toMatchObject({ offsetDays: -1, departments: ['Trade'], assigneeId: null });
    for (const offsetDays of ['', '1.5', 'x', 91]) expect(() => cleanTask({ ...task, offsetDays })).toThrow('liczbą całkowitą');
  });
  it('a new person needs a name and a real date', () => {
    expect(cleanOnboarding({ fullName: 'New One', laptop: 'mac', startDate: '' })).toEqual({ fullName: 'New One', jobTitle: null, department: null, startDate: null, laptop: 'mac' });
    expect(() => cleanOnboarding({ fullName: 'New One', laptop: 'mac', startDate: '2027-02-31' })).toThrow('Data startu');
  });
});

it('a device in use or reserved changes only through its own steps', () => {
  expect(manualStatuses('available')).toEqual(['repair', 'retired']);
  expect(manualStatuses('assigned')).toEqual([]);
  expect(manualStatuses('reserved')).toEqual([]);
});

it('search finds a device by type, code and person without Polish letters', () => {
  const item: Equipment = { id: '1', type: 'laptop', model: 'MacBook Air', code: 'NB_001', serial: null, notes: null, status: 'assigned', holderId: null, holderName: 'Łucja Test', holderLeft: true, onboardingId: null };
  expect(matchesEquipment(item, 'lucja laptop')).toBe(true);
  expect(matchesEquipment(item, 'nb_001')).toBe(true);
  expect(matchesEquipment(item, 'phone')).toBe(false);
});

it('progress counts skipped tasks as settled and late open ones as overdue', () => {
  const items = [
    { status: 'done' as const, dueOn: '2027-01-04' },
    { status: 'skipped' as const, dueOn: '2027-01-04' },
    { status: 'open' as const, dueOn: '2027-01-04' },
    { status: 'open' as const, dueOn: '2027-01-05' },
    { status: 'open' as const, dueOn: null },
  ];
  expect(progress(items, '2027-01-05')).toEqual({ done: 2, total: 5, overdue: 1 });
});

it('the wizard opens where work waits, for a helper at their own task', () => {
  const item = (stage: 'handover' | 'laptop' | 'phone', status: 'open' | 'done', assigneeId = 'lead') => ({ stage, status, assigneeId });
  const items = [item('handover', 'open'), item('laptop', 'open', 'net'), item('phone', 'open'), item('phone', 'done')];
  expect(startStage(items, null)).toBe('phone');
  expect(startStage(items, 'net')).toBe('laptop');
  expect(startStage(items, 'someone')).toBe('phone');
  expect(startStage([item('phone', 'done'), item('handover', 'done')], null)).toBe('handover');
  expect(startStage([item('phone', 'done')], null)).toBe('phone');
});

describe('the register: filters, groups and order', () => {
  const device = (id: string, rest: Partial<Equipment>): Equipment => ({ id, type: 'laptop', model: 'Book', code: null, serial: null, notes: null, status: 'available', holderId: null, holderName: null, holderLeft: false, onboardingId: null, ...rest });
  const items = [
    device('a', { code: 'L_10', status: 'assigned', holderId: 'u1', holderName: 'Żaneta Zet' }),
    device('b', { code: 'L_9', serial: 'S1' }),
    device('c', { type: 'phone', model: 'Phone', status: 'assigned', holderName: 'Adam Gone', holderLeft: true, notes: 'Where is it?' }),
    device('d', { type: 'mouse', model: 'Mouse', code: 'M_1', status: 'assigned', holderId: 'u1', holderName: 'Żaneta Zet' }),
  ];
  const none = { query: '', status: null, type: null, person: null, check: null };
  const ids = (list: Equipment[]) => list.map((e) => e.id).join('');

  it('filters work together', () => {
    expect(ids(filterEquipment(items, none))).toBe('abcd');
    expect(ids(filterEquipment(items, { ...none, person: 'u1' }))).toBe('ad');
    expect(ids(filterEquipment(items, { ...none, person: 'u1', type: 'mouse' }))).toBe('d');
    expect(ids(filterEquipment(items, { ...none, person: 'nobody' }))).toBe('b');
    expect(ids(filterEquipment(items, { ...none, status: 'left' }))).toBe('c');
    expect(ids(filterEquipment(items, { ...none, status: 'assigned', query: 'zaneta' }))).toBe('ad');
    expect((['note', 'no-code', 'no-serial'] as const).map((check) => ids(filterEquipment(items, { ...none, check })))).toEqual(['c', 'c', 'acd']);
  });
  it('groups have a fixed order, nobody last', () => {
    expect(groupEquipment(items, 'type').map((g) => [g.title, ids(g.items)])).toEqual([['Laptop', 'ab'], ['Phone', 'c'], ['Mouse', 'd']]);
    expect(groupEquipment(items, 'person').map((g) => [g.title, ids(g.items)])).toEqual([['Adam Gone', 'c'], ['Żaneta Zet', 'ad'], ['Nobody', 'b']]);
    expect(groupEquipment(items, 'status').map((g) => g.title)).toEqual(['Available', 'In use']);
    expect(groupEquipment([], 'none')).toEqual([]);
  });
  it('sorts codes as numbers and puts what is missing last', () => {
    expect(ids(sortEquipment(items, 'code'))).toBe('badc');
    expect(ids(sortEquipment(items, 'person'))).toBe('cadb');
  });
});
