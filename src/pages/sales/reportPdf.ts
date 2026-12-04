// The monthly sales reports as PDFs (Polish, like the reports themselves), made in the browser with pdfmake like the
// contracts (src/pages/contracts/pdf.ts), and all reports of a month in one ZIP. The tables are drawn from the facts
// saved with the report, the text is the approved (or draft) text.

import type { Content, TDocumentDefinitions } from 'pdfmake/interfaces';
import { zipSync } from 'fflate';
import {
  monthNamePl,
  reportFileName,
  type SalesReport,
  type TeamFacts,
  type TeamReportText,
  type TraderFacts,
  type TraderReportText,
} from '../../../shared/salesReports.ts';
import { buildPdf, saveBlob } from '../contracts/pdf';

const RED = '#CC1F1F';
const GREY = '#6B7280';
const LINE = '#E5E7EB';

const NUMBER = new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 0 });
export const plEur = (v: number | null | undefined) => (v == null || !Number.isFinite(Number(v)) ? '–' : `${NUMBER.format(Math.round(Number(v)))} EUR`);
export const plNum = (v: number | null | undefined) => (v == null || !Number.isFinite(Number(v)) ? '–' : NUMBER.format(Math.round(Number(v))));
export const plPct = (v: number | null | undefined) => (v == null || !Number.isFinite(Number(v)) ? '–' : `${Number(v).toFixed(0)}%`);
export const plHours = (v: number | null | undefined) => (v == null || !Number.isFinite(Number(v)) ? '–' : `${Number(v).toFixed(1).replace('.', ',')} h`);

/** Change against the month before, "+12%" / "−8%", or "–". */
export function change(now: number | null | undefined, before: number | null | undefined): string {
  if (now == null || before == null || !(Number(before) > 0)) return '–';
  const p = Math.round(((Number(now) - Number(before)) / Number(before)) * 100);
  return `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p)}%`;
}

const h2 = (text: string): Content => ({ text, fontSize: 12, bold: true, color: RED, margin: [0, 14, 0, 6] });
const para = (text: string): Content => (text ? { text, margin: [0, 0, 0, 6] } : '');
const bullets = (items: string[], ordered = false): Content =>
  items.length ? (ordered ? { ol: items, margin: [0, 0, 0, 6] } : { ul: items, margin: [0, 0, 0, 6] }) : { text: 'Brak.', color: GREY, margin: [0, 0, 0, 6] };

function table(head: string[], body: (string | number)[][], widths: (string | number)[], right: number[] = []): Content {
  if (!body.length) return { text: 'Brak danych.', color: GREY, margin: [0, 0, 0, 6] };
  return {
    table: {
      headerRows: 1,
      dontBreakRows: true,
      widths,
      body: [
        head.map((t, i) => ({ text: t, bold: true, fontSize: 8, fillColor: '#F5F5F5', alignment: right.includes(i) ? 'right' : 'left' })),
        ...body.map((r) => r.map((c, i) => ({ text: String(c ?? ''), alignment: right.includes(i) ? 'right' : 'left' }))),
      ],
    },
    layout: { hLineColor: () => LINE, vLineColor: () => LINE, hLineWidth: () => 0.5, vLineWidth: () => 0.5, paddingTop: () => 3, paddingBottom: () => 3 },
    margin: [0, 0, 0, 8],
  } as Content;
}

function header(title: string, who: string, report: SalesReport, logo?: string): Content[] {
  const partial = !report.metrics.period?.complete;
  return [
    {
      columns: [
        logo ? { image: logo, width: 110 } : { text: 'Nutri Partners', bold: true, color: RED },
        {
          stack: [
            { text: report.status === 'approved' ? 'Zatwierdzony' : 'Szkic', alignment: 'right', color: report.status === 'approved' ? '#166534' : GREY, bold: true },
            report.status === 'approved' && report.approvedBy ? { text: `${report.approvedBy}`, alignment: 'right', color: GREY, fontSize: 8 } : '',
          ],
        },
      ],
    },
    { text: title, fontSize: 18, bold: true, margin: [0, 14, 0, 0] },
    { text: `${who} · ${monthNamePl(report.month)}${partial ? ' (miesiąc w toku, raport częściowy)' : ''}`, color: GREY, margin: [0, 2, 0, 8] },
  ];
}

const SOURCES =
  'Źródła danych: kontrakty sprzedaży z Intranetu (a do końca 2026 r. także ze starego intranetu), przypisanie klientów (HubSpot), ' +
  'maile ze skrzynek handlowców podłączonych do bazy wiedzy (klasyfikacja i streszczenia AI), propozycje BID SELL z Apex. ' +
  'Kwoty to wartość kontraktów, nie marża. Tekst napisał Claude na podstawie tych danych; zarząd go sprawdził i poprawił.';

export function traderDocument(report: SalesReport & { scope: 'trader' }, logo?: string): TDocumentDefinitions {
  const f: TraderFacts = report.metrics;
  const t: TraderReportText = report.report;
  const m = f.month;
  const e = f.email;
  const te = f.teamEmail;
  const content: Content[] = [
    ...header('Raport miesięczny handlowca', report.fullName ?? f.trader?.fullName ?? '', report, logo),
    { text: t.rating, bold: true, fontSize: 11, margin: [0, 0, 0, 8] },
    h2('Podsumowanie'),
    {
      ul: [
        { text: [{ text: 'Kontrakty: ', bold: true }, t.summary.contracts] },
        { text: [{ text: 'Klienci: ', bold: true }, t.summary.customers] },
        { text: [{ text: 'Rynek: ', bold: true }, t.summary.market] },
        { text: [{ text: 'Maile: ', bold: true }, t.summary.emails] },
        { text: [{ text: 'Ryzyka: ', bold: true }, t.summary.risks] },
      ],
    },
    h2('Kontrakty i wyniki'),
    table(
      ['Kontrakty', 'Wartość', 'Klienci', 'Wolumen', 'Poprzedni miesiąc', 'Zmiana', 'Cel'],
      [[plNum(m?.contracts), plEur(m?.eur), plNum(m?.customers), `${plNum(m?.kg)} kg`, plEur(f.previousMonth?.eur), change(m?.eur, f.previousMonth?.eur), plEur(m?.targetEur)]],
      ['*', '*', '*', '*', '*', '*', '*'],
      [0, 1, 2, 3, 4, 5, 6],
    ),
    table(
      ['Miesiąc', 'Wartość', 'Kontrakty', 'Średnia zespołu'],
      (f.monthly ?? []).slice(-6).map((p) => [monthNamePl(p.month), plEur(p.eur), plNum(p.contracts), plEur(p.teamAvgEur)]),
      ['*', '*', '*', '*'],
      [1, 2, 3],
    ),
    { text: 'Najwięksi klienci miesiąca', bold: true, margin: [0, 4, 0, 4] },
    table(
      ['Klient', 'Kraj', 'Kontrakty', 'Wolumen', 'Wartość', 'Udział'],
      f.customers.slice(0, 10).map((c) => [`${c.name ?? '–'}${c.owned ? '' : ' *'}`, c.country ?? '–', plNum(c.contracts), `${plNum(c.kg)} kg`, plEur(c.eur), plPct(c.sharePct)]),
      ['*', 40, 50, 60, 70, 40],
      [2, 3, 4, 5],
    ),
    f.customers.some((c) => !c.owned) ? { text: '* klient nieprzypisany temu handlowcowi', fontSize: 8, color: GREY, margin: [0, -4, 0, 6] } : '',
    t.contractNotes.length ? { text: 'Do sprawdzenia', bold: true, margin: [0, 4, 0, 4] } : '',
    t.contractNotes.length ? bullets(t.contractNotes) : '',
    h2('Maile'),
    f.trader?.mailboxes
      ? table(
          ['', 'Handlowiec', 'Średnia zespołu'],
          [
            ['Wysłane', plNum(e?.sent), plNum(te?.sent)],
            ['Adresy zewnętrzne', plNum(e?.ext_addresses), plNum(te?.extAddresses)],
            ['Wątki z odpowiedzią klienta', plPct(e?.replied_pct), plPct(te?.repliedPct)],
            ['Odpowiada na maile klientów', plPct(e?.answered_pct), plPct(te?.answeredPct)],
            ['Mediana czasu odpowiedzi', plHours(e?.median_reply_h), plHours(te?.medianReplyH)],
            ['Odpowiedź w 24 h', plPct(e?.within24h_pct), plPct(te?.within24hPct)],
          ],
          ['*', 90, 90],
          [1, 2],
        )
      : { text: 'Skrzynka nie jest podłączona do bazy wiedzy.', color: GREY },
    para(t.emailNotes),
    { text: 'Propozycje Apex', bold: true, margin: [0, 4, 0, 4] },
    para(t.apexNotes),
    h2('Pipeline'),
    table(['Klient', 'Kraj', 'Temat', 'Etap'], t.pipeline.map((r) => [r.client, r.country, r.topic, r.stage]), [100, 40, '*', 90]),
    t.lost.length ? { text: 'Stracone lub zamarłe', bold: true, margin: [0, 4, 0, 4] } : '',
    t.lost.length ? table(['Klient', 'Temat', 'Powód'], t.lost.map((r) => [r.client, r.topic, r.reason]), [100, '*', 140]) : '',
    h2('Ryzyka i obserwacje'),
    bullets(t.risks),
    h2('Rekomendacje'),
    bullets(t.recommendations, true),
    { text: SOURCES, fontSize: 7.5, color: GREY, margin: [0, 16, 0, 0] },
  ];
  return document(content, `${report.fullName ?? 'Handlowiec'} · ${monthNamePl(report.month)}`);
}

export function teamDocument(report: SalesReport & { scope: 'team' }, logo?: string): TDocumentDefinitions {
  const f: TeamFacts = report.metrics;
  const t: TeamReportText = report.report;
  const content: Content[] = [
    ...header('Raport miesięczny zespołu sprzedaży', 'Zespół', report, logo),
    { text: t.rating, bold: true, fontSize: 11, margin: [0, 0, 0, 8] },
    para(t.intro),
    table(
      ['Kontrakty', 'Wartość', 'Klienci', 'Poprzedni miesiąc', 'Zmiana', 'Cel'],
      [[plNum(f.team?.contracts), plEur(f.team?.eur), plNum(f.team?.customers), plEur(f.team?.previousEur), change(f.team?.eur, f.team?.previousEur), plEur(f.team?.targetEur)]],
      ['*', '*', '*', '*', '*', '*'],
      [0, 1, 2, 3, 4, 5],
    ),
    h2('Handlowcy'),
    table(
      ['Handlowiec', 'Kontrakty', 'Wartość', 'Zmiana', 'Odpowiedź w 24 h', 'Ocena'],
      f.traders.map((r) => [r.fullName, plNum(r.contracts), plEur(r.eur), change(r.eur, r.previousEur), plPct(r.email?.within24h_pct), r.rating ?? '–']),
      [80, 42, 62, 40, 48, '*'],
      [1, 2, 3, 4],
    ),
    h2('Wnioski przekrojowe'),
    bullets(t.conclusions, true),
    h2('Największe szanse'),
    table(['Klient', 'Handlowiec', 'Temat', 'Szac. wartość', 'Etap'], t.opportunities.map((r) => [r.client, r.trader, r.topic, r.value, r.stage]), [90, 70, '*', 60, 70]),
    { text: 'Najwięksi klienci miesiąca', bold: true, margin: [0, 4, 0, 4] },
    table(['Klient', 'Kraj', 'Kontrakty', 'Wartość', 'Handlowcy'], f.customers.slice(0, 10).map((c) => [c.name ?? '–', c.country ?? '–', plNum(c.contracts), plEur(c.eur), c.traders ?? '–']), ['*', 40, 50, 70, 110], [2, 3]),
    h2('Ryzyka'),
    bullets(t.risks),
    h2('Rekomendacje dla zarządu'),
    bullets(t.recommendations, true),
    { text: SOURCES, fontSize: 7.5, color: GREY, margin: [0, 16, 0, 0] },
  ];
  return document(content, `Zespół · ${monthNamePl(report.month)}`);
}

function document(content: Content[], footerText: string): TDocumentDefinitions {
  return {
    pageSize: 'A4',
    pageMargins: [40, 40, 40, 46],
    defaultStyle: { fontSize: 9, lineHeight: 1.25 },
    content,
    footer: (page, pages) => ({
      columns: [
        { text: `Nutri Partners · ${footerText}`, color: GREY, fontSize: 7.5 },
        { text: `${page} / ${pages}`, alignment: 'right', color: GREY, fontSize: 7.5 },
      ],
      margin: [40, 12, 40, 0],
    }),
  };
}

export function reportDocument(report: SalesReport, logo?: string): TDocumentDefinitions {
  // pdfmake writes its layout into the definition (list items become objects): it gets a copy, never the page's state.
  const copy = structuredClone(report);
  return copy.scope === 'team' ? teamDocument(copy, logo) : traderDocument(copy, logo);
}

export const reportPdfBlob = (report: SalesReport) => buildPdf(null, ({ logo }) => reportDocument(report, logo));

export async function downloadReportPdf(report: SalesReport): Promise<void> {
  saveBlob(await reportPdfBlob(report), reportFileName(report.month, report.scope === 'team' ? null : report.fullName));
}

/** All reports of a month as one ZIP ("Raporty 2026-11.zip"). */
export async function downloadReportsZip(month: string, reports: SalesReport[]): Promise<void> {
  const files: Record<string, Uint8Array> = {};
  for (const r of reports) {
    const blob = await reportPdfBlob(r);
    files[reportFileName(r.month, r.scope === 'team' ? null : r.fullName)] = new Uint8Array(await blob.arrayBuffer());
  }
  const zip = zipSync(files, { level: 0 });
  saveBlob(new Blob([zip as BlobPart], { type: 'application/zip' }), `Raporty ${month.slice(0, 7)}.zip`);
}
