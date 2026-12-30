import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { advertTitle, readForm, readPracujPackage } from './pracujPackage';

// Made-up people, in the shape of the real package.
const form = (first: string, last: string, extra = '') =>
  `Imię: ${first}\r\nNazwisko: ${last}\nEmail: ${first}@example.com\nNumer telefonu: 500 000 000\nLokalizacja w ogłoszeniu: Rzeszów\nPortal: Pracuj.pl\nData złożenia aplikacji (UTC): 17.12.2026 08:05:09\nOcena: brak\n\n${extra}Wiadomość od kandydata\nTreść: Dzień dobry\nEmail: inny@example.com\n\n\n\nZgody:\nZgoda na przyszłe rekrutacje [data wyrażenia: 17.12.2026]\n`;
const pdf = strToU8('%PDF-1.4');

describe('the package from Pracuj.pl', () => {
  it('reads the fields only above the first section', () => {
    const f = readForm(form('Żaneta', 'Testowa', 'Odpowiedzi na pytania\n1. Oczekiwania finansowe netto\n5000 – 6000\n\n'));
    expect(f).toMatchObject({ firstName: 'Żaneta', lastName: 'Testowa', email: 'Żaneta@example.com', phone: '500 000 000', location: 'Rzeszów', appliedAt: '2026-12-17T08:05:09Z' });
    expect(f.text).toMatch(/^Odpowiedzi na pytania/);
    expect(f.text).toContain('inny@example.com');
    expect(f.text).toContain('[data wyrażenia: 17.12.2026]');
    expect(f.text).not.toMatch(/\n{3}|\r/);
  });

  it('gives each person their form and files, by the number of the folder', () => {
    const zip = zipSync({
      '17_12_2026/jan_testowy_100000002/2026_12_17_jan_testowy.txt': strToU8(form('Jan', 'Testowy')),
      '17_12_2026/jan_testowy_100000002/Życiorys.pdf': pdf,
      '17_12_2026/jan_testowy_100000002/program.exe': pdf,
      '17_12_2026/ewa_probna_100000003/2026_12_17_ewa_probna.txt': strToU8(form('Ewa', 'Próbna')),
      '17_12_2026/ewa_probna_100000003/cv.txt': strToU8('CV'),
      'readme.txt': strToU8('x'),
    });
    const [jan, ewa] = readPracujPackage(zip);
    expect(jan).toMatchObject({ pracujId: 100000002, lastName: 'Testowy', skipped: 1 });
    expect(jan.files.map((f) => [f.name, f.mime])).toEqual([['Życiorys.pdf', 'application/pdf']]);
    expect(ewa.files.map((f) => f.name)).toEqual(['cv.txt']);
  });

  it('refuses another file, and a package whose form has changed', () => {
    expect(() => readPracujPackage(pdf)).toThrow('could not be opened');
    expect(() => readPracujPackage(zipSync({ 'a/cv.pdf': pdf }))).toThrow('No applications');
    expect(() => readPracujPackage(zipSync({ 'a/jan_testowy_100000002/2026_12_17_jan.txt': strToU8('Name = Jan') }))).toThrow('changed the format');
  });

  it('takes the title of the advert from the file name', () => {
    expect(advertTitle('junior_trader_8000000 (1).zip')).toBe('Junior trader');
    expect(advertTitle('specjalista_ds._logistyki_8000000.zip')).toBe('Specjalista ds. logistyki');
  });
});
