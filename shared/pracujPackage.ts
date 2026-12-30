// The file from "Pobierz kandydatów" in Strefa Pracuj.pl (30.12.2026), read in the browser: Pracuj.pl has no public
// API and refuses a sign-in by a program, so a person downloads the package and imports it in Recruitment.
//
//   <job_advert_title>_<advert number>.zip
//     DD_MM_YYYY/<first>_<last>_<number>/YYYY_MM_DD_<first>_<last>.txt   the form: fields, answers, message, consents
//     DD_MM_YYYY/<first>_<last>_<number>/<any name>.pdf|docx|odt         the CV
//
// The number at the end of the folder is the key against taking an application twice.

import { strFromU8, unzipSync } from 'fflate';
import { RecruitmentError, fileType } from './recruitment.ts';

export interface PackageApplication {
  pracujId: number;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  location: string;
  appliedAt: string;
  /** Answers to the questions, the candidate's message and the consents, as in the file. */
  text: string;
  files: { name: string; mime: string; bytes: Uint8Array<ArrayBuffer> }[];
  /** Files Recruitment cannot keep (another type). */
  skipped: number;
}

/** A name without the UTF-8 flag in the ZIP comes out as Latin-1: put it right when it reads as UTF-8. */
function zipName(name: string): string {
  if (/[\u0080-\u00ff]/.test(name) && [...name].every((c) => c.charCodeAt(0) < 256)) {
    try {
      name = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(name, (c) => c.charCodeAt(0)));
    } catch {
      // Latin-1 after all.
    }
  }
  return name.normalize('NFC');
}

const SECTION = /^\s*(odpowiedzi na pytania|wiadomość od kandydata|zgody)\b/i;

/** The form of one candidate. Only the lines above the first section are fields: below, the candidate writes freely. */
export function readForm(raw: string): Omit<PackageApplication, 'pracujId' | 'files' | 'skipped'> {
  const lines = raw.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').normalize('NFC').split('\n');
  const at = lines.findIndex((l) => SECTION.test(l));
  const head = at < 0 ? lines : lines.slice(0, at);
  const field = (label: string) => {
    const line = head.find((l) => l.trim().toLowerCase().startsWith(label));
    return line ? line.trim().slice(label.length).replace(/^\s*(\([^)]*\))?\s*:?\s*/, '').trim() : '';
  };
  const date = /(\d{2})\.(\d{2})\.(\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?/.exec(field('data złożenia aplikacji'));
  return {
    firstName: field('imię'),
    lastName: field('nazwisko'),
    email: field('email') || field('e-mail'),
    phone: field('numer telefonu'),
    location: field('lokalizacja w ogłoszeniu'),
    appliedAt: date ? `${date[3]}-${date[2]}-${date[1]}T${date[4]}:${date[5]}:${date[6] ?? '00'}Z` : '',
    text: at < 0 ? '' : lines.slice(at).join('\n').replace(/\n{3,}/g, '\n\n').trim(),
  };
}

/** "junior_trader_1234567 (1).zip" → "Junior trader" (the person can correct it before the import). */
export function advertTitle(fileName: string): string {
  const words = fileName.normalize('NFC').replace(/\.zip$/i, '').replace(/\s*\(\d+\)$/, '').replace(/_\d+$/, '').replace(/_+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function readPracujPackage(zip: Uint8Array): PackageApplication[] {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(zip);
  } catch {
    throw new RecruitmentError('This file could not be opened. Choose the ZIP file downloaded from Pracuj.pl.');
  }
  const folders = new Map<number, { name: string; bytes: Uint8Array }[]>();
  for (const [path, bytes] of Object.entries(entries)) {
    const parts = zipName(path).split('/');
    const name = parts.pop() ?? '';
    const id = /_(\d{5,15})$/.exec(parts.pop() ?? '')?.[1];
    if (!name || !id) continue;
    folders.set(Number(id), [...(folders.get(Number(id)) ?? []), { name, bytes }]);
  }
  const found: PackageApplication[] = [];
  for (const [pracujId, files] of folders) {
    // The form is the TXT named after the date; a CV may be a TXT too.
    const form = files.find((f) => /^\d{4}_\d{2}_\d{2}_.*\.txt$/i.test(f.name));
    if (!form) continue;
    const others = files.filter((f) => f !== form);
    const kept = others.flatMap((f) => {
      const mime = fileType(f.name);
      return mime && f.bytes.length ? [{ name: f.name, mime, bytes: new Uint8Array(f.bytes) }] : [];
    });
    found.push({ pracujId, ...readForm(strFromU8(form.bytes)), files: kept, skipped: others.length - kept.length });
  }
  if (!found.length) throw new RecruitmentError('No applications from Pracuj.pl were found in this file. Choose the ZIP file from "Pobierz kandydatów".');
  // Better to stop than to make cards without names and contact details.
  if (found.every((a) => !a.email || !a.lastName || !a.appliedAt)) throw new RecruitmentError('Pracuj.pl has changed the format of this file. Nothing was imported; tell the administrator.');
  return found.sort((a, b) => a.appliedAt.localeCompare(b.appliedAt));
}
