//   POST /api/news/upload  body UploadRequest → UploadResponse   (a post's photos: administrators and editors;
//                                                                 a comment's photos, `for: 'comment'`: everyone with News)
//
// One-time upload links to the private "intranet" bucket, so photos go from the browser straight to storage (no
// size limit of the functions). The paths are random; a post accepts only paths of this shape (shared/news.ts), and a
// comment only paths with its author's id (news/comments/<id>/…), so nobody can attach or delete someone else's photo.

import { randomUUID } from 'node:crypto';
import { COMMENT_IMAGES_MAX, IMAGE_EXTENSIONS, IMAGE_TYPES, IMAGES_MAX, type ImageType } from '../../shared/news.js';
import type { UploadRequest, UploadResponse } from '../../shared/newsApi.js';
import { requireApp } from '../_lib/auth.js';
import { handle, HttpError, json, readJson } from '../_lib/http.js';
import { BUCKET, isEditor } from '../_lib/news.js';
import { db } from '../_lib/supabase.js';

export function POST(request: Request): Promise<Response> {
  return handle(async () => {
    const viewer = await requireApp(request, 'news');
    const body = await readJson<Partial<UploadRequest>>(request);
    const types = Array.isArray(body.types) ? body.types : [];
    if (body.for === 'comment') {
      if (!types.length || types.length > COMMENT_IMAGES_MAX || !types.every((t) => t === 'image/jpeg')) {
        throw new HttpError(400, `A comment can have from 1 to ${COMMENT_IMAGES_MAX} photos.`);
      }
      const uploads: UploadResponse['uploads'] = [];
      for (let i = 0; i < types.length; i++) {
        const path = `news/comments/${viewer.id}/${randomUUID()}.jpg`;
        const { data, error } = await db().storage.from(BUCKET).createSignedUploadUrl(path);
        if (error) throw error;
        uploads.push({ path, token: data.token });
      }
      return json({ uploads } satisfies UploadResponse);
    }
    if (!(await isEditor(viewer))) throw new HttpError(403, 'Only administrators and news editors can add photos.');
    if (!types.length || types.length > IMAGES_MAX || !types.every((t): t is ImageType => (IMAGE_TYPES as readonly string[]).includes(t))) {
      throw new HttpError(400, `Add from 1 to ${IMAGES_MAX} photos (JPEG, PNG or WebP).`);
    }
    const folder = randomUUID();
    const uploads: UploadResponse['uploads'] = [];
    for (const type of types) {
      const path = `news/${folder}/${randomUUID()}.${IMAGE_EXTENSIONS[type]}`;
      const { data, error } = await db().storage.from(BUCKET).createSignedUploadUrl(path);
      if (error) throw error;
      uploads.push({ path, token: data.token });
    }
    return json({ uploads } satisfies UploadResponse);
  });
}
