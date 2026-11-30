import { describe, expect, it } from 'vitest';
import { placeLabel } from './places';

describe('placeLabel', () => {
  it('joins name, street, town and country', () => {
    expect(placeLabel({ properties: { name: 'Conference Centre', street: 'Main Street', housenumber: '5', postcode: '00-001', city: 'Sample Town', country: 'Poland' } }))
      .toBe('Conference Centre, Main Street 5, 00-001 Sample Town, Poland');
  });

  it('leaves out what repeats and what is missing', () => {
    expect(placeLabel({ properties: { name: 'Sample Town', city: 'Sample Town', country: 'Poland' } })).toBe('Sample Town, Poland');
    expect(placeLabel({ properties: { street: 'Main Street', village: 'Village' } })).toBe('Main Street, Village');
    expect(placeLabel({})).toBe('');
  });
});
