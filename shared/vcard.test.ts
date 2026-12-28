import { describe, expect, it } from 'vitest';
import { internationalPhone, vcard, vcardFileName, type ContactPerson } from './vcard';

const anna: ContactPerson = {
  id: 'id-1', email: 'anna@example.com', name: 'Anna Maria Łęcka', jobTitle: 'Buyer, senior', department: 'Trade',
  phone: null, mobile: '600 100 200', linkedin: 'https://www.linkedin.com/in/anna', officeId: 'o1',
};
const office = { id: 'o1', name: 'City', address: 'Main 1/2, City, Poland' };
const unfold = (text: string) => text.replace(/\r\n /g, '');

describe('vcard', () => {
  it('has the name, company, job, numbers, e-mail, office and LinkedIn', () => {
    expect(vcard(anna, office).split('\r\n')).toEqual([
      'BEGIN:VCARD', 'VERSION:3.0', 'UID:id-1', 'N:Łęcka;Anna Maria;;;', 'FN:Anna Maria Łęcka', 'ORG:Nutri Partners;Trade', 'TITLE:Buyer\\, senior',
      'TEL;TYPE=CELL:+48600100200', 'EMAIL;TYPE=INTERNET,WORK:anna@example.com', 'ADR;TYPE=WORK:;;Main 1/2\\, City\\, Poland;;;;',
      'item1.URL:https://www.linkedin.com/in/anna', 'item1.X-ABLabel:LinkedIn', 'END:VCARD', '',
    ]);
  });
  it('leaves out what is not filled in and uses the e-mail when there is no name', () => {
    const card = vcard({ ...anna, name: null, jobTitle: null, department: null, mobile: null, linkedin: null });
    expect(card).toContain('N:;anna@example.com;;;\r\nFN:anna@example.com\r\nORG:Nutri Partners\r\nEMAIL');
    expect(card).not.toMatch(/TEL|TITLE|ADR|URL|PHOTO/);
  });
  it('folds long lines at 75 bytes without breaking characters', () => {
    const photo = 'A'.repeat(500);
    const jobTitle = 'ż'.repeat(90);
    const card = vcard({ ...anna, jobTitle }, undefined, photo);
    for (const line of card.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(unfold(card)).toContain(`PHOTO;ENCODING=b;TYPE=JPEG:${photo}\r\n`);
    expect(unfold(card)).toContain(`TITLE:${jobTitle}\r\n`);
  });
  it('a line break typed into a field cannot add lines to the file', () => {
    expect(vcard({ ...anna, jobTitle: 'a\r\nTEL:1' })).toContain('TITLE:a\\nTEL:1\r\n');
  });
});

it('internationalPhone adds the Polish code only where it is missing', () => {
  expect(['600 100 200', '+48 600-100-200', '0048 600100200', '48600100200', '+44 20 7946 0000', '17 123'].map(internationalPhone)).toEqual([
    '+48600100200', '+48600100200', '+48600100200', '+48600100200', '+442079460000', '17123',
  ]);
});

it('vcardFileName keeps plain letters', () => {
  expect(vcardFileName('Anna Łęcka-Żak')).toBe('Anna-Lecka-Zak.vcf');
  expect(vcardFileName('"\r\n')).toBe('contact.vcf');
});
