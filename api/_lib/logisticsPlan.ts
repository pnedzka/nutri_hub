// The logistics morning plan (K11, Paweł 30.12.2026): every working day the Logistics department gets one e-mail and one
// bell with what changed in the delivery plan: deadlines that passed, deadlines that are close, shipments of today and
// the next working day, deliveries to organise, and things to check. The data is Contracts → Deliveries
// (shared/deliveries.ts). One message for all contracts, not one per contract. Pure, tested in logisticsPlan.test.ts;
// remindLogistics in api/_lib/contracts.ts reads the data and sends.

import type { ContractStatus } from '../../shared/contractsApi.js';
import { collectedAtNamedPlace, customerPickup, deliveryGroup, shippedShare, type DeliveryItem } from '../../shared/deliveries.js';
import { formatNumber } from '../../shared/format.js';
import { isWorkingDay, parseDate, toIso } from '../../shared/leave.js';
import type { MailSection } from './apexMail.js';
import type { Notice, Recipient } from './notifications.js';

/** A sales delivery whose window ends within this many working days (and is not shipped) is "due soon". */
export const DUE_WITHIN = 3;
/** A delivery is announced this many working days before its window opens: time to book the transport. */
export const ANNOUNCE_BEFORE = 3;
/** Rows of one section; the rest is counted, with the whole list in Deliveries. */
export const MAX_ROWS = 15;
/** Shipments without a tracking number are repeated on Mondays for this many days. */
const TRACKING_DAYS = 14;

export const LOGISTICS_PLAN_SUBJECT = 'logistics:plan';

const SIGNED: readonly ContractStatus[] = ['signed', 'client_signed'];

/** The day `n` working days after (or, below zero, before) `day`. */
export function shiftWorkingDays(day: string, n: number): string {
  const date = parseDate(day)!;
  let left = Math.abs(n);
  while (left > 0) {
    date.setUTCDate(date.getUTCDate() + Math.sign(n));
    if (isWorkingDay(date)) left--;
  }
  return toIso(date);
}

export type Check = 'unsigned' | 'list-late' | 'no-tracking' | 'arrived' | 'no-date';

export interface LogisticsPlan {
  /** The window ended since the last working day and the goods are not (all) shipped. */
  newOverdue: DeliveryItem[];
  /** Overdue for longer; listed only on the first working day of the week. */
  oldOverdue: DeliveryItem[];
  listOld: boolean;
  dueSoon: DeliveryItem[];
  /** Goods that leave or arrive today or on the next working day. */
  transports: { item: DeliveryItem; day: string }[];
  /** The delivery window opens in ANNOUNCE_BEFORE working days. */
  toOrganise: DeliveryItem[];
  checks: { item: DeliveryItem; why: Check }[];
}

const windowOf = (i: DeliveryItem) => ({ from: i.delivery.dateFrom || i.delivery.dateTo, to: i.delivery.dateTo || i.delivery.dateFrom });

export function logisticsPlan(items: DeliveryItem[], today: string): LogisticsPlan {
  const last = shiftWorkingDays(today, -1);
  const next = shiftWorkingDays(today, 1);
  const soon = shiftWorkingDays(today, DUE_WITHIN);
  const announceAfter = shiftWorkingDays(today, ANNOUNCE_BEFORE - 1);
  const announce = shiftWorkingDays(today, ANNOUNCE_BEFORE);
  const trackingSince = toIso(new Date(parseDate(today)!.getTime() - TRACKING_DAYS * 86_400_000));
  // The first working day of the week (Monday, or Tuesday after a holiday): a look at everything still open.
  const weekday = (iso: string) => (parseDate(iso)!.getUTCDay() + 6) % 7;
  const listOld = weekday(today) < weekday(last) || Date.parse(today) - Date.parse(last) >= 7 * 86_400_000;

  const plan: LogisticsPlan = { newOverdue: [], oldOverdue: [], listOld, dueSoon: [], transports: [], toOrganise: [], checks: [] };
  const sorted = [...items].sort((a, b) => windowOf(a).to.localeCompare(windowOf(b).to) || a.id.localeCompare(b.id));
  for (const item of sorted) {
    const { from, to } = windowOf(item);
    const signed = SIGNED.includes(item.status);
    const sale = item.type === 'S';
    const shipped = sale && deliveryGroup(item, today) === 'done';

    // Sales: shipments leave on the day of their packing list. Purchases: the window opens today or on the next day.
    const planned = item.packingLists.filter((l) => l.status !== 'cancelled' && l.data?.shipmentDate);
    if (sale) {
      const days = [...new Set(planned.map((l) => l.data.shipmentDate.slice(0, 10)))].filter((d) => d >= today && d <= next).sort();
      days.forEach((day) => plan.transports.push({ item, day }));
    } else if (signed && from && from >= today && from <= next) {
      plan.transports.push({ item, day: from });
    }

    // Shipped without a tracking number or link: on the next working day, then on Mondays. Not when the client collects.
    if (sale && !customerPickup(item) && !item.shipping?.trackingNumber && !item.shipping?.trackingLink) {
      const left = planned.filter((l) => l.status === 'issued').map((l) => l.data.shipmentDate.slice(0, 10)).filter((d) => d < today && d >= trackingSince);
      if (left.some((d) => d >= last) || (listOld && left.length)) plan.checks.push({ item, why: 'no-tracking' });
    }
    if (shipped) continue;

    if (!from) {
      if (signed && listOld) plan.checks.push({ item, why: 'no-date' });
      continue;
    }
    if (to < today) {
      if (sale) (to >= last ? plan.newOverdue : plan.oldOverdue).push(item);
      // Nobody records an arrival in the Intranet, so the end of the window is only a question, once.
      else if (signed && to >= last) plan.checks.push({ item, why: 'arrived' });
      continue;
    }
    // Close to the delivery and the contract is still on its way through the approvals.
    if (!signed && from <= announce) plan.checks.push({ item, why: 'unsigned' });
    if (sale && planned.some((l) => l.status !== 'issued' && l.data.shipmentDate.slice(0, 10) < today)) plan.checks.push({ item, why: 'list-late' });
    if (sale && to <= soon) plan.dueSoon.push(item);
    else if (signed && from > announceAfter && from <= announce) plan.toOrganise.push(item);
  }
  plan.transports.sort((a, b) => a.day.localeCompare(b.day) || a.item.id.localeCompare(b.item.id));
  plan.toOrganise.sort((a, b) => windowOf(a).from.localeCompare(windowOf(b).from) || a.id.localeCompare(b.id));
  return plan;
}

/** Whether there is anything to write about today (older overdue deliveries alone wait for the weekly list). */
export const hasNews = (p: LogisticsPlan): boolean =>
  p.newOverdue.length + p.dueSoon.length + p.transports.length + p.toOrganise.length + p.checks.length > 0 || (p.listOld && p.oldOverdue.length > 0);

const countries = new Intl.DisplayNames(['pl'], { type: 'region' });
const countryPl = (code: string) => (/^[A-Z]{2}$/i.test(code) ? countries.of(code.toUpperCase()) ?? code : code);

const datePl = (iso: string) => iso.slice(0, 10).split('-').reverse().join('.');
const windowPl = (i: DeliveryItem) => {
  const { from, to } = windowOf(i);
  return !from ? 'bez terminu' : from === to ? datePl(from) : `${datePl(from)} – ${datePl(to)}`;
};

function goodsPl(item: DeliveryItem): string {
  const shown = item.products.slice(0, 2).map((p) => `${p.name} ${formatNumber(p.quantity)} ${p.unit}`.replace(/ (?=\d{3}\b)| (?=(?:KG|MT|PCS)$)/g, '\u00a0'));
  const more = item.products.length - shown.length;
  return shown.join(', ') + (more > 0 ? ` i ${more} więcej` : '');
}

/** Who moves the goods and where, from the Incoterms (the rules of deliveryRoute, in Polish). */
function transportPl(item: DeliveryItem): string {
  const term = item.delivery.incoterm.toUpperCase();
  const place = [item.delivery.city, countryPl(item.delivery.country)].filter(Boolean).join(', ');
  const atOrigin = collectedAtNamedPlace(term);
  if (item.type === 'P') return atOrigin ? `odbieramy my (${[term, place].filter(Boolean).join(' ')})` : `dowozi dostawca (${[term, place].filter(Boolean).join(' ')})`;
  if (customerPickup(item)) return 'klient odbiera z naszego magazynu';
  return atOrigin ? `odbiera klient (${[term, place].filter(Boolean).join(' ')})` : `wysyłamy (${[term, place].filter(Boolean).join(' ')})`;
}

/** What still stops a sales delivery. */
function statePl(item: DeliveryItem): string {
  if (!SIGNED.includes(item.status)) return 'kontrakt jeszcze niepodpisany';
  const lists = item.packingLists.filter((l) => l.status !== 'cancelled');
  const share = shippedShare(item) ?? 0;
  const parts = [
    share > 0 && share < 1 ? `wydano ${Math.min(99, Math.round(share * 100))}%` : '',
    lists.some((l) => l.status === 'signature') ? 'packing lista czeka na podpis' : lists.some((l) => l.status === 'draft') ? 'packing lista w szkicu' : '',
    lists.length ? '' : 'brak packing listy',
  ];
  return parts.filter(Boolean).join(', ');
}

const CHECK_PL: Record<Check, string> = {
  unsigned: 'termin blisko, a kontrakt jeszcze niepodpisany',
  'list-late': 'minęła data wysyłki z packing listy, a lista nie jest podpisana',
  'no-tracking': 'wysłane, brak numeru śledzenia w Shipping details',
  arrived: 'okno dostawy minęło, sprawdź, czy towar dotarł',
  'no-date': 'podpisany kontrakt bez terminu dostawy',
};

function sectionsOf(plan: LogisticsPlan, today: string, baseUrl: string): MailSection[] {
  const row = (item: DeliveryItem, first: string, last = '') => ({
    title: `${item.id} · ${item.companyName}`,
    url: `${baseUrl}/contracts/${encodeURIComponent(item.id)}`,
    text: [first, goodsPl(item), transportPl(item), last].filter(Boolean).join(' · '),
  });
  const section = (title: string, tone: MailSection['tone'], rows: MailSection['rows'], note?: string): MailSection[] =>
    rows.length ? [{ title: `${title} (${rows.length})`, tone, rows: rows.slice(0, MAX_ROWS), note: [rows.length > MAX_ROWS && `I jeszcze ${rows.length - MAX_ROWS}: pełna lista w Deliveries.`, note].filter(Boolean).join(' ') || null }] : [];
  const late = (i: DeliveryItem) => row(i, `termin ${windowPl(i)}`, statePl(i));
  const closes = 'Dostawa znika z zaległych, gdy podpisana packing lista obejmuje cały towar.';
  return [
    ...section('Nowe po terminie', 'red', plan.newOverdue.map(late), closes),
    ...(plan.listOld ? section('Wciąż po terminie', 'red', plan.oldOverdue.map(late), plan.newOverdue.length ? undefined : closes) : []),
    ...section('Termin się kończy', 'amber', plan.dueSoon.map((i) => row(i, windowOf(i).to === today ? 'ostatni dzień: dziś' : `ostatni dzień: ${datePl(windowOf(i).to)}`, statePl(i)))),
    ...section('Do sprawdzenia', 'amber', plan.checks.map(({ item, why }) => row(item, CHECK_PL[why], why === 'no-date' ? '' : `termin ${windowPl(item)}`))),
    ...section('Transporty dziś i w następnym dniu roboczym', 'navy', plan.transports.map(({ item, day }) =>
      item.type === 'S' ? row(item, `wysyłka ${day === today ? 'dziś' : datePl(day)}`, statePl(item)) : row(item, `zakup, termin ${windowPl(item)}`))),
    ...section('Do zorganizowania: termin zaczyna się za 3 dni robocze', 'navy', plan.toOrganise.map((i) =>
      row(i, `${i.type === 'S' ? 'sprzedaż' : 'zakup'}, ${windowPl(i)}`, i.type === 'S' ? statePl(i) : ''))),
  ];
}

/** The one message of the day for the Logistics department, or null when there is nothing new. */
export function logisticsPlanNotice(plan: LogisticsPlan, to: Recipient[], today: string, baseUrl: string): Notice | null {
  if (!to.length || !hasNews(plan)) return null;
  const overdue = plan.newOverdue.length + plan.oldOverdue.length;
  // Older overdue deliveries are only counted, except in the weekly list.
  const older = !plan.listOld && plan.oldOverdue.length ? ` Starsze zaległości (${plan.oldOverdue.length}) są w Deliveries, a ich lista przyjdzie w pierwszym dniu roboczym tygodnia.` : '';
  const act = overdue + plan.dueSoon.length + plan.checks.length > 0;
  const body = [
    overdue && `${overdue} overdue${plan.newOverdue.length ? ` (${plan.newOverdue.length} new)` : ''}`,
    plan.dueSoon.length && `${plan.dueSoon.length} due within ${DUE_WITHIN} working days`,
    plan.transports.length && `${plan.transports.length} moving today or next working day`,
    plan.toOrganise.length && `${plan.toOrganise.length} to organise`,
    plan.checks.length && `${plan.checks.length} to check`,
  ].filter(Boolean).join(' · ');
  return {
    module: 'contracts',
    kind: act ? 'contracts.logistics.plan.turn' : 'contracts.logistics.plan',
    to,
    actorId: null,
    title: act ? 'Deliveries that need attention today' : 'Deliveries coming up',
    body,
    link: '/contracts/deliveries',
    subject: LOGISTICS_PLAN_SUBJECT,
    email: {
      module: 'Logistyka',
      title: `Plan dostaw na ${datePl(today)}`,
      lead: `poniżej dostawy, którymi warto się dziś zająć. Numer kontraktu otwiera jego szczegóły.${older}`,
      sections: sectionsOf(plan, today, baseUrl),
      button: 'Otwórz Deliveries',
      footer: 'Wiadomość przychodzi w dni robocze do działu Logistics, tylko gdy jest coś nowego. Dane z zakładki Deliveries w Intranecie Nutri Partners.',
    },
  };
}
