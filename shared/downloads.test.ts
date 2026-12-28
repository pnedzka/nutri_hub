import { describe, expect, it } from 'vitest';
import { cleanDownload, cleanFile, formatSize, groupDownloads, managesDownloads, MAX_DOWNLOAD_BYTES, searchDownloads, titleFrom, type DownloadFile } from './downloads';

const file = (title: string, category = '', rest: Partial<DownloadFile> = {}): DownloadFile => ({
  id: title, title, category, description: '', fileName: `${title}.pdf`, size: 1000, fileAt: '2026-12-28T10:00:00Z', fileBy: null, ...rest,
});

describe('Downloads', () => {
  it('is managed by administrators and people with the permission', () => {
    expect(managesDownloads({ role: 'admin', apps: [] })).toBe(true);
    expect(managesDownloads({ role: 'user', apps: ['downloads-admin'] })).toBe(true);
    expect(managesDownloads({ role: 'user', apps: ['news'] })).toBe(false);
  });

  it('accepts documents and refuses programs, web pages, empty and too big files', () => {
    expect(cleanFile({ fileName: ' Papier firmowy.DOCX ', size: 10 })).toEqual({ fileName: 'Papier firmowy.DOCX', size: 10, extension: 'docx' });
    expect(cleanFile({ fileName: '../a/b.pdf', size: 10 }).fileName).toBe('.._a_b.pdf');
    const long = cleanFile({ fileName: `${'x'.repeat(300)}.pdf`, size: 10 }).fileName;
    expect(long).toHaveLength(160);
    expect(long.endsWith('x.pdf')).toBe(true);
    for (const fileName of ['setup.exe', 'page.html', 'x.pdf.js', 'pdf', '.pdf', undefined]) expect(() => cleanFile({ fileName, size: 10 }), String(fileName)).toThrow(/type of file/);
    expect(() => cleanFile({ fileName: 'a.pdf', size: 0 })).toThrow(/empty/);
    expect(() => cleanFile({ fileName: 'a.pdf', size: MAX_DOWNLOAD_BYTES + 1 })).toThrow(/too big/);
  });

  it('needs a name and tidies the rest', () => {
    expect(cleanDownload({ title: ' Letterhead ', category: 'Brand   files' })).toEqual({ title: 'Letterhead', description: '', category: 'Brand files' });
    expect(cleanDownload({ title: 'A', category: 'other files' }).category).toBe('');
    expect(() => cleanDownload({ title: ' ' })).toThrow('Enter the name.');
    expect(() => cleanDownload(null)).toThrow('Enter the name.');
  });

  it('groups by category, with files without one last', () => {
    const groups = groupDownloads([file('Zebra'), file('Logo', 'brand'), file('Letterhead 10', 'Brand'), file('Letterhead 2', 'Brand'), file('Form', 'Administration')]);
    expect(groups.map((g) => [g.title, g.files.map((f) => f.title)])).toEqual([
      ['Administration', ['Form']], ['Brand', ['Letterhead 2', 'Letterhead 10', 'Logo']], ['Other files', ['Zebra']],
    ]);
  });

  it('finds words anywhere, also without Polish letters', () => {
    const files = [file('Wzór umowy', 'Dokumenty'), file('Logo', 'Brand', { description: 'White, for dark backgrounds' })];
    expect(searchDownloads(files, 'wzor DOKUM').map((f) => f.title)).toEqual(['Wzór umowy']);
    expect(searchDownloads(files, 'dark logo').map((f) => f.title)).toEqual(['Logo']);
    expect(searchDownloads(files, ' ')).toHaveLength(2);
  });

  it('writes sizes and suggests a name', () => {
    expect([200, 340 * 1024, 2 * 1024 * 1024, 2.44 * 1024 * 1024].map(formatSize)).toEqual(['1 KB', '340 KB', '2 MB', '2.4 MB']);
    expect(titleFrom('Letterhead_EN v2.docx')).toBe('Letterhead EN v2');
  });
});
