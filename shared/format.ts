// One way to write amounts, quantities and dates on every screen (Paweł, 23.12.2026, D1): "17 002.00 EUR",
// "1 250.5 kg", "24 Nov 2026", "24 Nov 2026, 07:14". Documents (PDF) and e-mails in Polish keep their own formats.

/** A number with a space between thousands: "1 250.5". */
export const formatNumber = (value: number, maxDigits = 3, minDigits = 0): string =>
  value.toLocaleString('en-GB', { minimumFractionDigits: minDigits, maximumFractionDigits: maxDigits }).replace(/,/g, ' ');

/** A unit as it is written next to a number: "kg", "pcs", "MT". */
export const formatUnit = (unit: string): string => ({ KG: 'kg', PCS: 'pcs', '1000PCS': '1000 pcs' })[unit] ?? unit;

/** An amount with its currency: "17 002.00 EUR". */
export const formatMoney = (amount: number, currency: string): string => `${formatNumber(amount, 2, 2)} ${currency}`;

/** A sum on a result tile or in a report, in whole units: "17 002 EUR". */
export const formatWholeMoney = (amount: number, currency = 'EUR'): string => `${formatNumber(Math.round(amount), 0)} ${currency}`;

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Warsaw' });
const DAY_TIME = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Warsaw' });

/** A day ("2026-11-24") or a moment, as the Polish day: "24 Nov 2026"; `empty` without a date. */
export const formatDay = (iso: string | null | undefined, empty = ''): string =>
  iso ? DAY.format(new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso)) : empty;

const DAY_PL = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Warsaw' });

/** The same day in Polish, for Onboarding: "24 lis 2026". */
export const formatDayPl = (iso: string | null | undefined, empty = ''): string =>
  iso ? DAY_PL.format(new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso)) : empty;

/** A moment in Polish time: "24 Nov 2026, 07:14"; `empty` without one. */
export const formatDayTime = (iso: string | null | undefined, empty = ''): string => (iso ? DAY_TIME.format(new Date(iso)) : empty);

/** Two days as a range, without repeating what they share: "12–19 Dec 2026", "28 Dec 2026 – 4 Jan 2027". */
export function formatDayRange(from: string, to: string): string {
  if (from.slice(0, 10) === to.slice(0, 10)) return formatDay(from);
  const [a, b] = [formatDay(from).split(' '), formatDay(to).split(' ')];
  if (a[2] !== b[2]) return `${a.join(' ')} – ${b.join(' ')}`;
  return a[1] === b[1] ? `${a[0]}–${b.join(' ')}` : `${a[0]} ${a[1]} – ${b.join(' ')}`;
}
