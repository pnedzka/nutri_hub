import { describe, expect, it } from 'vitest';
import { photoFileName, setJpegDpi } from './signaturePhoto';

function jfifHeader(): Uint8Array {
  // SOI, APP0 (length 16), "JFIF\0", version 1.1, units 0, density 1×1, no thumbnail.
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);
}

describe('setJpegDpi', () => {
  it('writes 192 DPI into the JFIF header', () => {
    const bytes = jfifHeader();
    expect(setJpegDpi(bytes, 192)).toBe(true);
    expect([...bytes.slice(13, 18)]).toEqual([1, 0, 192, 0, 192]);
  });

  it('leaves a file without a JFIF header alone', () => {
    const exif = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x10, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0, 0, 0, 0, 0, 0]);
    const copy = exif.slice();
    expect(setJpegDpi(exif, 192)).toBe(false);
    expect(exif).toEqual(copy);
  });
});

describe('photoFileName', () => {
  it('is stable for one profile photo and changes with a new one', async () => {
    const a = await photoFileName('avatars/1/a.jpg');
    expect(a).toMatch(/^[0-9a-f]{16}\.jpg$/);
    expect(await photoFileName('avatars/1/a.jpg')).toBe(a);
    expect(await photoFileName('avatars/1/b.jpg')).not.toBe(a);
  });
});
