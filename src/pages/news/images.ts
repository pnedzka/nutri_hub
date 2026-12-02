import { api } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import { IMAGE_MAX_SIDE } from '../../../shared/news';
import type { ShownImage, UploadRequest, UploadResponse } from '../../../shared/newsApi';

/** A photo made smaller in the browser before upload: at most IMAGE_MAX_SIDE px on the longer side, JPEG. */
export async function preparePhoto(file: File): Promise<{ blob: Blob; width: number; height: number }> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(`${file.name}: this file cannot be read as a photo. Use JPEG, PNG or WebP.`);
  }
  const scale = Math.min(1, IMAGE_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Your browser cannot prepare photos.');
  // JPEG has no transparency: transparent parts of a PNG become white, not black.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  if (!blob) throw new Error(`${file.name}: the photo could not be prepared.`);
  return { blob, width, height };
}

/** Uploads photos (made smaller in the browser) straight to storage, for a post or for a comment; returns them as they
 * are shown, with a local preview link that the caller revokes (`previews`). */
export async function uploadPhotos(
  files: File[],
  onProgress: (done: number) => void,
  previews: string[],
  purpose: NonNullable<UploadRequest['for']> = 'post',
): Promise<ShownImage[]> {
  if (!files.length || !supabase) return [];
  const request: UploadRequest = { types: files.map(() => 'image/jpeg'), ...(purpose === 'comment' ? { for: 'comment' as const } : {}) };
  const { uploads } = await api<UploadResponse>('/api/news/upload', { method: 'POST', body: request });
  const result: ShownImage[] = [];
  for (const [i, file] of files.entries()) {
    const photo = await preparePhoto(file);
    const { path, token } = uploads[i];
    const { error: uploadError } = await supabase.storage.from('intranet').uploadToSignedUrl(path, token, photo.blob, { contentType: 'image/jpeg' });
    if (uploadError) throw new Error(`${file.name}: ${uploadError.message}`);
    const url = URL.createObjectURL(photo.blob);
    previews.push(url);
    result.push({ path, width: photo.width, height: photo.height, url });
    onProgress(i + 1);
  }
  return result;
}
