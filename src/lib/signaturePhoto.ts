// The signed-in person's photo from My profile in the Intranet, as a public image the signature can link to.
//
// The Intranet keeps profile photos in its private "intranet" bucket (avatars/<id>/…) behind links that expire after
// a day, which is no use in an e-mail. So the generator makes a small copy in the public "signature-photos" bucket
// (nutri_hub db/schema.sql: each person writes only their own folder, <user id>/…) and the signature links to that.
// The file name comes from the profile photo's path: a new profile photo gets a new file, and signatures already sent
// keep showing the photo they were sent with.

import type { SupabaseClient } from '@supabase/supabase-js';

export const PHOTO_BUCKET = 'signature-photos';

/** Shown at 84×84 px (Nowoczesna; Baner shows 60). The file is 2× for sharp Retina screens. */
const SHOWN = 84;
const FILE = SHOWN * 2;

/**
 * Sets the JPEG's resolution to 192 DPI (the logo does the same): Outlook loses the image size in replies and then
 * shows the file at its DPI size, so a 168 px file at 192 DPI stays 84 px. Returns false when the file has no JFIF
 * header to change.
 */
export function setJpegDpi(bytes: Uint8Array, dpi: number): boolean {
  // SOI (FFD8), APP0 marker (FFE0), length, "JFIF\0", version, units, Xdensity, Ydensity.
  const jfif = [0x4a, 0x46, 0x49, 0x46, 0x00];
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff || bytes[3] !== 0xe0) return false;
  if (!jfif.every((b, i) => bytes[6 + i] === b)) return false;
  bytes[13] = 1; // dots per inch
  bytes[14] = dpi >> 8;
  bytes[15] = dpi & 0xff;
  bytes[16] = dpi >> 8;
  bytes[17] = dpi & 0xff;
  return true;
}

/** Short, stable name for a profile photo path (same photo → same file → same link). */
export async function photoFileName(avatarPath: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(avatarPath));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 16)}.jpg`;
}

/** Square, centre-cropped JPEG; 168 px at 192 DPI, or 84 px when the browser's JPEG has no JFIF header. */
async function squareJpeg(source: Blob): Promise<Blob> {
  const image = await createImageBitmap(source);
  const side = Math.min(image.width, image.height);
  const render = async (size: number) => {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas');
    // White under transparent PNGs (JPEG has no transparency, black would show instead).
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, size, size);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, size, size);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    if (!blob) throw new Error('jpeg');
    return new Uint8Array(await blob.arrayBuffer());
  };
  const big = await render(FILE);
  if (setJpegDpi(big, 192)) return new Blob([big], { type: 'image/jpeg' });
  return new Blob([await render(SHOWN)], { type: 'image/jpeg' });
}

/**
 * Public link to the person's signature photo, made from their Intranet profile photo when needed; null without a
 * profile photo or when it cannot be made (the form then keeps its photo field as it is).
 */
export async function signaturePhotoUrl(supabase: SupabaseClient, userId: string): Promise<string | null> {
  const { data } = await supabase.from('profiles').select('avatar_path').eq('id', userId).maybeSingle();
  const avatarPath = typeof data?.avatar_path === 'string' ? data.avatar_path : null;
  if (!avatarPath) return null;

  const name = await photoFileName(avatarPath);
  const path = `${userId}/${name}`;
  const bucket = supabase.storage.from(PHOTO_BUCKET);
  const publicUrl = bucket.getPublicUrl(path).data.publicUrl;

  const { data: existing, error: listError } = await bucket.list(userId, { search: name });
  if (listError) return null;
  if (existing?.some((f) => f.name === name)) return publicUrl;

  const { data: original, error: downloadError } = await supabase.storage.from('intranet').download(avatarPath);
  if (downloadError || !original) return null;
  const jpeg = await squareJpeg(original);
  const { error: uploadError } = await bucket.upload(path, jpeg, {
    contentType: 'image/jpeg',
    cacheControl: '31536000',
    upsert: true,
  });
  return uploadError ? null : publicUrl;
}
