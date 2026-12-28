// Downloads (/downloads, Paweł 28.12.2026): company files everyone may download, e.g. the letterhead. Administrators and
// people with 'downloads-admin' add, replace and delete them. Rules shared by the page and api/_lib/downloads.ts.

import { canUse, type Role } from './access.js';

export const MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;
export const OTHER_FILES = 'Other files';

/** Documents, spreadsheets, presentations, pictures, fonts and archives; never programs or web pages. */
export const DOWNLOAD_EXTENSIONS = [
  'pdf', 'doc', 'docx', 'dot', 'dotx', 'odt', 'rtf', 'txt', 'xls', 'xlsx', 'xlt', 'xltx', 'ods', 'csv', 'ppt', 'pptx', 'pot', 'potx', 'odp',
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'eps', 'ai', 'psd', 'indd', 'heic', 'tif', 'tiff', 'mp4', 'mov', 'ttf', 'otf', 'zip', 'vcf', 'ics',
] as const;

export interface DownloadFile {
  id: string;
  title: string;
  description: string;
  category: string;
  fileName: string;
  size: number;
  /** When and by whom the file was last put in. */
  fileAt: string;
  fileBy: string | null;
}

export interface DownloadInput {
  title: string;
  description: string;
  category: string;
}

export class DownloadError extends Error {}

export const managesDownloads = (person: { role: Role; apps: readonly string[] }) => canUse(person, 'downloads-admin');

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

export function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(dot + 1).toLowerCase() : '';
}

/** The name and size of a chosen file, or an error that says what is wrong. */
export function cleanFile(input: { fileName?: unknown; size?: unknown }): { fileName: string; size: number; extension: string } {
  const given = text(input.fileName).normalize('NFC').replace(/[\\/:*?"<>|\p{Cc}]/gu, '_');
  const extension = extensionOf(given);
  if (!(DOWNLOAD_EXTENSIONS as readonly string[]).includes(extension)) {
    throw new DownloadError('This type of file cannot be added. Use a document, spreadsheet, presentation, picture or a ZIP.');
  }
  // A long name keeps its extension.
  const end = `.${extension}`;
  const fileName = given.length > 160 ? given.slice(0, 160 - end.length) + end : given;
  const size = Number(input.size);
  if (!Number.isSafeInteger(size) || size < 1) throw new DownloadError('The file is empty.');
  if (size > MAX_DOWNLOAD_BYTES) throw new DownloadError('The file is too big (50 MB at most).');
  return { fileName, size, extension };
}

export function cleanDownload(input: unknown): DownloadInput {
  const from = (input ?? {}) as Partial<Record<keyof DownloadInput, unknown>>;
  const value = { title: text(from.title), description: text(from.description), category: text(from.category).replace(/\s+/g, ' ') };
  if (!value.title) throw new DownloadError('Enter the name.');
  if (value.title.length > 120) throw new DownloadError('The name is too long (120 characters at most).');
  if (value.description.length > 500) throw new DownloadError('The description is too long (500 characters at most).');
  if (value.category.length > 60) throw new DownloadError('The category is too long (60 characters at most).');
  if (value.category.toLowerCase() === OTHER_FILES.toLowerCase()) value.category = '';
  return value;
}

/** "Letterhead_EN.docx" → "Letterhead EN": the name suggested for a chosen file. */
export const titleFrom = (fileName: string) => fileName.replace(/\.[^.]+$/, '').replace(/[_\s]+/g, ' ').trim().slice(0, 120);

export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace(/\.0$/, '')} MB`;
}

const plain = (value: string) => value.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/\p{M}/gu, '');

/** The files with every word of the search in the name, description, category or file name; Polish letters optional. */
export function searchDownloads(files: readonly DownloadFile[], query: string): DownloadFile[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return files.filter((f) => {
    const all = plain(`${f.title} ${f.description} ${f.category || OTHER_FILES} ${f.fileName}`);
    return words.every((w) => all.includes(w));
  });
}

/** Categories by name (upper and lower case together), files by name inside; files without one come last. */
export function groupDownloads(files: readonly DownloadFile[]): { title: string; files: DownloadFile[] }[] {
  const groups = new Map<string, { title: string; files: DownloadFile[] }>();
  for (const file of [...files].sort((a, b) => a.title.localeCompare(b.title, 'pl', { numeric: true }))) {
    const key = file.category.toLowerCase();
    const group = groups.get(key) ?? { title: file.category || OTHER_FILES, files: [] };
    group.files.push(file);
    groups.set(key, group);
  }
  return [...groups].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b, 'pl'))).map(([, group]) => group);
}
