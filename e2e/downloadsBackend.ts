import type { Request } from '@playwright/test';
import { cleanDownload, cleanFile, DownloadError, managesDownloads, type DownloadFile } from '../shared/downloads.ts';
import type { Role } from '../shared/access.ts';

// Downloads (api/_lib/downloads.ts) in memory, with the server's rules. Every file is made up.

export interface DownloadsFake {
  files: DownloadFile[];
}

export function downloadsFake(): DownloadsFake {
  const file = (n: number, title: string, category: string, fileName: string, size: number, description = ''): DownloadFile => ({
    id: `00000000-0000-4000-8000-00000000d00${n}`, title, category, fileName, size, description, fileAt: '2026-12-28T10:00:00Z', fileBy: 'Ada Admin',
  });
  return {
    files: [
      file(1, 'Letterhead', 'Letterhead', 'Letterhead.docx', 340 * 1024, 'For letters to clients and offices. Keep the margins.'),
      file(2, 'Letterhead (PDF)', 'Letterhead', 'Letterhead.pdf', 210 * 1024),
      file(3, 'Logo, all versions', 'Logos', 'Logo.zip', 4.2 * 1024 * 1024, 'PNG and SVG, also white for dark backgrounds.'),
      file(4, 'Travel expenses', 'Forms', 'Travel expenses.xlsx', 48 * 1024),
      file(5, 'Company presentation', '', 'Company presentation.pptx', 12 * 1024 * 1024),
    ],
  };
}

export function downloadsAnswer(fake: DownloadsFake, request: Request, url: URL, me: { name: string; role: Role; apps: string[] }): { body: unknown; status?: number } {
  const canManage = managesDownloads(me);
  if (request.method() === 'GET') {
    if (url.searchParams.get('view') !== 'file') return { body: { files: fake.files, canManage } };
    return { body: { url: `http://supabase.test/storage/v1/object/sign/downloads/${url.searchParams.get('id')}` } };
  }
  if (!canManage) return { status: 403, body: { error: 'Only people who manage downloads can change them.' } };
  const body = request.postDataJSON() as { action: string; id?: string; fileName?: string; size?: number; file?: unknown; upload?: { path: string; fileName: string } };
  try {
    if (body.action === 'upload') {
      const { extension, size } = cleanFile(body);
      return { body: { path: `${size}.${extension}`, token: 'once' } };
    }
    if (body.action === 'delete') fake.files = fake.files.filter((f) => f.id !== body.id);
    else {
      const stored = body.upload && { fileName: body.upload.fileName, size: parseInt(body.upload.path, 10), fileAt: new Date().toISOString(), fileBy: me.name };
      const old = fake.files.find((f) => f.id === body.id);
      if (old) Object.assign(old, cleanDownload(body.file), stored);
      else fake.files.push({ id: `00000000-0000-4000-8000-00000000d0${10 + fake.files.length}`, ...cleanDownload(body.file), ...stored! });
    }
    return { body: { ok: true } };
  } catch (error) {
    if (error instanceof DownloadError) return { status: 400, body: { error: error.message } };
    throw error;
  }
}
