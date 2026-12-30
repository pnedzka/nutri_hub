import { formatDay, formatDayTime, formatNumber } from '../../../shared/format.ts';
import { sharePct } from '../../../shared/salesApi.ts';

// Small pieces of text and layout shared by Sales performance and My results.

export const shortDate = (iso: string | null | undefined) => formatDay(iso, '–');
export const num = (v: number | null | undefined) => (v == null ? '–' : formatNumber(Number(v)));

/** In a grid of two columns the last tile of an odd number fills the row (phones and tablets). */
export const TILES = 'grid grid-cols-2 gap-3 max-lg:[&>*:last-child:nth-child(odd)]:col-span-2';

export const hours = (v: number | null | undefined) => (v == null ? '–' : `${formatNumber(Number(v))} h`);
export const share = (part: number, whole: number) => {
  const p = sharePct(part, whole);
  return p == null ? '–' : `${p}%`;
};
export const INQUIRY_NOTE =
  'One row per need of a client, across threads and mailboxes (the sales case history). Inquiries count in the period they arrived in.';


export const syncedNote = (at: string | null | undefined) =>
  at ? `Margins from Financial Department as of ${formatDayTime(at)}` : 'Margins from Financial Department are not copied yet';
