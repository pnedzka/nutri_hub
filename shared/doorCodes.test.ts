import { describe, expect, it } from 'vitest';
import { canManageDoorCodes, cleanDoorCodes, DoorCodeError, resolveDoorCodes, sortOffices } from './doorCodes.ts';

describe('door codes', () => {
  it('administrators and people with "Manage door codes" change the codes', () => {
    expect(canManageDoorCodes({ role: 'admin', apps: [] })).toBe(true);
    expect(canManageDoorCodes({ role: 'user', apps: ['door-codes-admin'] })).toBe(true);
    expect(canManageDoorCodes({ role: 'user', apps: ['leave', 'news'] })).toBe(false);
  });

  it('shows the person’s own office first, then by name', () => {
    const list = [{ office: 'Rzeszów', mine: false }, { office: 'Lublin', mine: false }, { office: 'Warszawa', mine: true }];
    expect(sortOffices(list).map((o) => o.office)).toEqual(['Warszawa', 'Lublin', 'Rzeszów']);
  });

  it('cleans the rows of the form and leaves out empty ones', () => {
    expect(cleanDoorCodes([{ label: '  Downstairs   door ', code: '12 34' }, { label: '', code: '' }, { id: 'a', label: 'Upstairs door', code: '' }, { label: 'Gate', code: '12*#ab' }])).toEqual([
      { id: null, label: 'Downstairs door', code: '1234' },
      { id: 'a', label: 'Upstairs door', code: null },
      { id: null, label: 'Gate', code: '12*#AB' },
    ]);
  });

  it('refuses bad codes, missing names and duplicates', () => {
    expect(() => cleanDoorCodes([{ label: 'Door', code: '1' }])).toThrow(DoorCodeError);
    expect(() => cleanDoorCodes([{ label: 'Door', code: '12x4' }])).toThrow(/2–16 digits/);
    expect(() => cleanDoorCodes([{ label: '', code: '1234' }])).toThrow(/name of its door/);
    expect(() => cleanDoorCodes([{ label: 'Door', code: '' }])).toThrow(/Enter the code/);
    expect(() => cleanDoorCodes([{ label: 'Door', code: '1234' }, { label: 'door', code: '5678' }])).toThrow(/same name/);
    expect(() => cleanDoorCodes(Array.from({ length: 5 }, (_, i) => ({ label: `D${i}`, code: '1234' })))).toThrow(/at most 4/);
    expect(() => cleanDoorCodes('1234')).toThrow(DoorCodeError);
  });

  it('keeps a saved code left empty, and says so when it is gone', () => {
    const saved = [{ id: 'a', code: '9876' }];
    expect(resolveDoorCodes([{ id: 'a', label: 'Upstairs', code: null }, { id: null, label: 'Down', code: '1111' }], saved)).toEqual([
      { label: 'Upstairs', code: '9876' },
      { label: 'Down', code: '1111' },
    ]);
    expect(() => resolveDoorCodes([{ id: 'b', label: 'Upstairs', code: null }], saved)).toThrow(/Enter it again/);
  });
});
