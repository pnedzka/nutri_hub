// Downloads (/downloads, 28.12.2026): company files for everyone signed in. Served by api/people.ts with
// ?resource=downloads (12-function limit). Shapes and rules: shared/downloads.ts, table download_files, private bucket
// "downloads". Files go between the browser and storage directly: a one-time link to upload, a short one to download.
//
//   GET  ?resource=downloads                    → { files, canManage }
//   GET  ?resource=downloads&view=file&id=<id>  → { url }     (5 minutes, saved under the file's own name)
//   POST { action: 'upload', fileName, size }   → { path, token }                       (the rest: people who manage)
//   POST { action: 'save', id?, file, upload?: { path, fileName } } → { id }   new, corrected or replaced file
//   POST { action: 'delete', id }               → { ok }

import { randomUUID } from 'node:crypto';
import { cleanDownload, cleanFile, DOWNLOAD_EXTENSIONS, DownloadError, extensionOf, managesDownloads, type DownloadFile } from '../../shared/downloads.js';
import { isUuid } from '../../shared/profile.js';
import { requireUser } from './auth.js';
import { handle, HttpError, json, readJson } from './http.js';
import { logError } from './monitoring.js';
import { db } from './supabase.js';

const BUCKET = 'downloads';
const LINK_SECONDS = 300;
const PATH = new RegExp(`^[0-9a-f-]{36}\\.(${DOWNLOAD_EXTENSIONS.join('|')})$`);

export const isDownloadsRequest = (request: Request) => new URL(request.url).searchParams.get('resource') === 'downloads';

/** Every file, for the page and the AI Assistant (everyone may see them all). */
export async function listDownloads(): Promise<DownloadFile[]> {
  const { data, error } = await db().from('download_files').select('id, title, description, category, file_name, size_bytes, file_at, file_by').order('title');
  if (error) throw error;
  const rows = data ?? [];
  const ids = [...new Set(rows.map((r) => r.file_by).filter(Boolean))];
  const names = new Map<string, string>();
  if (ids.length) {
    const people = await db().from('profiles').select('id, full_name, email').in('id', ids);
    if (people.error) throw people.error;
    for (const p of people.data ?? []) names.set(String(p.id), String(p.full_name || p.email));
  }
  return rows.map((r) => ({
    id: String(r.id), title: String(r.title), description: String(r.description), category: String(r.category), fileName: String(r.file_name),
    size: Number(r.size_bytes), fileAt: String(r.file_at), fileBy: names.get(String(r.file_by)) ?? null,
  }));
}

function checked<T>(clean: () => T): T {
  try {
    return clean();
  } catch (error) {
    if (error instanceof DownloadError) throw new HttpError(400, error.message);
    throw error;
  }
}

async function pathOf(id: unknown): Promise<{ path: string; fileName: string }> {
  if (!isUuid(id)) throw new HttpError(400, 'File ID is invalid.');
  const { data, error } = await db().from('download_files').select('path, file_name').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, 'This file is no longer here. Refresh the page.');
  return { path: String(data.path), fileName: String(data.file_name) };
}

/** Takes a file out of storage; the list is already right, so a failure is only logged. */
async function removeStored(path: string): Promise<void> {
  const { error } = await db().storage.from(BUCKET).remove([path]);
  if (error) logError('downloads.remove', error);
}

/** The uploaded file as storage has it: its real size, not the one the browser gave. */
async function uploaded(upload: { path?: unknown; fileName?: unknown }): Promise<{ path: string; file_name: string; size_bytes: number }> {
  const path = typeof upload.path === 'string' ? upload.path : '';
  if (!PATH.test(path)) throw new HttpError(400, 'The file was not uploaded.');
  // A path that already belongs to a file must not be attached (or removed below) again.
  const used = await db().from('download_files').select('id').eq('path', path).maybeSingle();
  if (used.error) throw used.error;
  if (used.data) throw new HttpError(400, 'This file is already on the list.');
  const { data, error } = await db().storage.from(BUCKET).list('', { search: path });
  if (error) throw error;
  const stored = (data ?? []).find((f) => f.name === path);
  if (!stored) throw new HttpError(400, 'The file was not uploaded. Try again.');
  const { fileName, size, extension } = checked(() => cleanFile({ fileName: upload.fileName, size: stored.metadata?.size }));
  if (extension !== extensionOf(path)) throw new HttpError(400, 'The file was not uploaded. Try again.');
  return { path, file_name: fileName, size_bytes: size };
}

export function downloadsGet(request: Request): Promise<Response> {
  return handle(async () => {
    const me = await requireUser(request);
    const params = new URL(request.url).searchParams;
    if (params.get('view') === 'file') {
      const { path, fileName } = await pathOf(params.get('id'));
      const { data, error } = await db().storage.from(BUCKET).createSignedUrl(path, LINK_SECONDS, { download: fileName });
      if (error) throw error;
      return json({ url: data.signedUrl });
    }
    return json({ files: await listDownloads(), canManage: managesDownloads(me) });
  });
}

export function downloadsPost(request: Request): Promise<Response> {
  return handle(async () => {
    const me = await requireUser(request);
    if (!managesDownloads(me)) throw new HttpError(403, 'Only people who manage downloads can change them.');
    const body = await readJson<{ action?: unknown; id?: unknown; fileName?: unknown; size?: unknown; file?: unknown; upload?: { path?: unknown; fileName?: unknown } }>(request);
    switch (body.action) {
      case 'upload': {
        const { extension } = checked(() => cleanFile(body));
        const path = `${randomUUID()}.${extension}`;
        const { data, error } = await db().storage.from(BUCKET).createSignedUploadUrl(path);
        if (error) throw error;
        return json({ path, token: data.token });
      }
      case 'save': {
        const file = checked(() => cleanDownload(body.file));
        const old = body.id === undefined ? null : await pathOf(body.id);
        if (!old && !body.upload) throw new HttpError(400, 'Choose a file.');
        const stored = body.upload ? await uploaded(body.upload) : null;
        const values = { ...file, ...(stored && { ...stored, file_at: new Date().toISOString(), file_by: me.id }) };
        const { data, error } = old
          ? await db().from('download_files').update(values).eq('id', String(body.id)).select('id').maybeSingle()
          : await db().from('download_files').insert({ ...values, created_by: me.id }).select('id').maybeSingle();
        if (error || !data) {
          if (stored) await removeStored(stored.path);
          if (error) throw error;
          throw new HttpError(404, 'Someone has just deleted this file.');
        }
        if (old && stored) await removeStored(old.path);
        return json({ id: String(data.id) });
      }
      case 'delete': {
        const { path } = await pathOf(body.id);
        const { error } = await db().from('download_files').delete().eq('id', String(body.id));
        if (error) throw error;
        await removeStored(path);
        return json({ ok: true });
      }
      default:
        throw new HttpError(400, 'Unknown action.');
    }
  });
}
