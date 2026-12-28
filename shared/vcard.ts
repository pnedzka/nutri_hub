// Contact files (vCard 3.0, .vcf): a colleague, or everyone in Team, for the phone's address book (Paweł 28.12.2026).
// iPhone, Mac (Contacts, iCloud), Android and Outlook all read version 3.0. Made on the server (api/_lib/contacts.ts).

import type { Office, TeamMember } from './profile.js';

export const COMPANY = 'Nutri Partners';

export type ContactPerson = Omit<TeamMember, 'avatarUrl' | 'managerId'>;

/** Text of a value: backslash, comma, semicolon and line breaks escaped (RFC 2426). */
const esc = (value: string) => value.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/([,;])/g, '\\$1');

/** A number with the country code, so the phone recognises who calls also abroad: Polish numbers may be typed without it. */
export function internationalPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (phone.trim().startsWith('+')) return `+${digits}`;
  if (digits.startsWith('00')) return `+${digits.slice(2)}`;
  if (digits.length === 9) return `+48${digits}`;
  if (digits.length === 11 && digits.startsWith('48')) return `+${digits}`;
  return digits;
}

/** Lines longer than 75 bytes go on in the next one after a space, never in the middle of a character. */
function fold(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let part = '';
  let bytes = 0;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    if (bytes + size > 75) {
      parts.push(part);
      part = ' ';
      bytes = 1;
    }
    part += ch;
    bytes += size;
  }
  return [...parts, part].join('\r\n');
}

/** One person; `photo` is a JPEG in base64. The last word of the name is the family name. */
export function vcard(person: ContactPerson, office?: Office, photo?: string | null): string {
  const words = (person.name ?? '').trim().split(/\s+/).filter(Boolean);
  const family = words.length > 1 ? words[words.length - 1] : '';
  const given = words.length > 1 ? words.slice(0, -1).join(' ') : (words[0] ?? person.email);
  return [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `UID:${person.id}`,
    `N:${esc(family)};${esc(given)};;;`,
    `FN:${esc(words.join(' ') || person.email)}`,
    `ORG:${esc(COMPANY)}${person.department ? `;${esc(person.department)}` : ''}`,
    person.jobTitle && `TITLE:${esc(person.jobTitle)}`,
    person.mobile && `TEL;TYPE=CELL:${internationalPhone(person.mobile)}`,
    person.phone && `TEL;TYPE=WORK,VOICE:${internationalPhone(person.phone)}`,
    `EMAIL;TYPE=INTERNET,WORK:${esc(person.email)}`,
    office?.address && `ADR;TYPE=WORK:;;${esc(office.address)};;;;`,
    person.linkedin && `item1.URL:${person.linkedin}`,
    person.linkedin && 'item1.X-ABLabel:LinkedIn',
    photo && `PHOTO;ENCODING=b;TYPE=JPEG:${photo}`,
    'END:VCARD',
  ]
    .filter((line): line is string => Boolean(line))
    .map((line) => `${fold(line)}\r\n`)
    .join('');
}

/** "Anna Łęcka" → "Anna-Lecka.vcf": plain letters, because the name travels in an HTTP header. */
export function vcardFileName(name: string): string {
  const plain = name.replace(/ł/g, 'l').replace(/Ł/g, 'L').normalize('NFD').replace(/[^A-Za-z0-9]+/g, (m) => (/^[\u0300-\u036f]+$/.test(m) ? '' : '-')).replace(/^-+|-+$/g, '');
  return `${plain || 'contact'}.vcf`;
}
