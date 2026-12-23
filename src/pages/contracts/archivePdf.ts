// An old contract from the intranet (Contracts → Archive (old intranet)) as a PDF, made in the browser like the contracts
// of the module (pdf.ts). Paweł 17.12.2026: administration (Jadwiga Woźny, Klaudia Adamek) and administrators download
// old contracts as PDF ("Download old contracts as PDF", contracts-archive-pdf). The intranet's own PDF is not kept,
// so this is a copy made from the data in the archive; nothing is signed again.

import type { Content, TDocumentDefinitions } from 'pdfmake/interfaces';
import { INCOTERM_NAMES, TERMS_TITLE, countryName, money, type Incoterm } from '../../../shared/contractsApi.ts';
import { archiveDate, archiveLineTotal, filled, type ArchiveContract, type ArchiveDate, type ArchiveParty } from '../../../shared/contractsArchive.ts';
import { NUTRI_PARTNERS, buildPdf, saveBlob } from './pdf';

const RED = '#CC1F1F';
const GREY = '#6B7280';

const date = (value: ArchiveDate) => {
  const iso = archiveDate(value);
  return iso ? new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
};

function heading(text: string): Content {
  return { text, style: 'h2', margin: [0, 14, 0, 6] };
}

function rows(pairs: [string, string][]): Content {
  const shown = pairs.filter(([, v]) => v);
  return shown.length
    ? { table: { widths: [90, '*'], body: shown.map(([k, v]) => [{ text: k, color: GREY }, v]) }, layout: 'noBorders' }
    : { text: 'Not filled in.', color: GREY };
}

const address = (p: ArchiveParty | null | undefined) =>
  p ? [filled(p.street), [filled(p.postalCode), filled(p.city)].filter(Boolean).join(' '), filled(p.countryCode) ? countryName(filled(p.countryCode)) : ''].filter(Boolean).join(', ') : '';
const person = (p: ArchiveParty | null | undefined) =>
  p ? [[filled(p.contactPersonFirstName), filled(p.contactPersonLastName)].filter(Boolean).join(' '), filled(p.contactPersonPosition)].filter(Boolean).join(' – ') : '';

function partyBlock(title: string, pairs: [string, string][]): Content {
  return [{ text: title, bold: true, margin: [0, 0, 0, 4] }, rows(pairs)];
}

/** The document definition (exported for tests). */
export function archiveDocument(c: ArchiveContract, images: { logo?: string }): TDocumentDefinitions {
  const sale = c.type === 'S';
  const ourRole = sale ? 'Seller' : 'Buyer';
  const theirRole = sale ? 'Buyer' : 'Supplier';
  const buyer = c.buyer;
  const pay = c.paymentTerms;
  const delivery = c.delivery;

  const productTable: Content = {
    table: {
      headerRows: 1,
      widths: ['*', 'auto', 'auto', 'auto'],
      body: [
        ['Product', 'Quantity', 'Unit price', 'Total'].map((t, i) => ({ text: t, bold: true, alignment: i ? 'right' : 'left', fillColor: '#F5F5F5' })),
        ...c.lines.map((line) => {
          const currency = filled(line.currency) || c.currency;
          const total = archiveLineTotal(line);
          return [
            [filled(line.productName) || 'Product', filled(line.productGrade)].filter(Boolean).join(' · '),
            { text: [filled(line.quantity), filled(line.unit)].filter(Boolean).join(' '), alignment: 'right' },
            { text: filled(line.unitPrice) ? `${filled(line.unitPrice)} ${currency} / ${filled(line.priceUnit) || filled(line.unit)}` : '', alignment: 'right' },
            { text: total === null ? '' : money(total, currency), alignment: 'right' },
          ];
        }),
        [{ text: 'Total (net)', bold: true, colSpan: 3 }, '', '', { text: money(Number(c.amount) || 0, c.currency), bold: true, alignment: 'right' }],
      ],
    },
    layout: { hLineColor: () => '#E5E7EB', vLineColor: () => '#E5E7EB', paddingTop: () => 4, paddingBottom: () => 4 },
  } as Content;

  const basis = filled(delivery?.deliveryBasis);
  const incoterm = basis ? `${basis}${INCOTERM_NAMES[basis as Incoterm] ? ` – ${INCOTERM_NAMES[basis as Incoterm]}` : ''}${delivery?.byAir ? ' (by air)' : ''}` : '';
  const from = date(delivery?.dateFrom);
  const to = date(delivery?.dateTo);
  const terms = TERMS_TITLE[sale ? 'S' : 'P'];

  const signatureBox = (title: string, name: string, note: string): Content => ({
    stack: [
      { text: title, bold: true },
      { text: note || ' ', color: GREY, italics: true, margin: [0, 24, 0, 6] },
      { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 200, y2: 0, lineWidth: 0.5, lineColor: GREY }] },
      { text: name, color: GREY, margin: [0, 3, 0, 0] },
    ],
  });

  return {
    pageSize: 'A4',
    pageMargins: [40, 40, 40, 50],
    info: { title: `${sale ? 'Sales' : 'Purchase'} contract ${c.id}`, author: NUTRI_PARTNERS.name },
    defaultStyle: { font: 'Roboto', fontSize: 9.5, lineHeight: 1.2 },
    styles: { h1: { fontSize: 16, bold: true }, h2: { fontSize: 11, bold: true, color: RED } },
    footer: (page, pages) => ({ text: `${c.id} · copy from the intranet archive · page ${page} of ${pages}`, alignment: 'center', color: GREY, fontSize: 8 }),
    content: [
      {
        columns: [
          images.logo ? { image: images.logo, width: 130 } : { text: 'Nutri Partners', bold: true, fontSize: 14 },
          {
            stack: [{ text: sale ? 'SALES CONTRACT' : 'PURCHASE CONTRACT', style: 'h1' }, `No. ${c.id}`, ...(c.submissionDate ? [`Date: ${date(c.submissionDate)}`] : [])],
            alignment: 'right',
          },
        ],
      },
      heading('Parties'),
      {
        columns: [
          partyBlock(ourRole, [
            ['Name', NUTRI_PARTNERS.name],
            ['Address', `${NUTRI_PARTNERS.street}, ${NUTRI_PARTNERS.postalCode} ${NUTRI_PARTNERS.city}`],
            ['Country', NUTRI_PARTNERS.country],
            ['VAT ID', NUTRI_PARTNERS.vatId],
            ['Represented by', filled(c.representative)],
            ['E-mail', NUTRI_PARTNERS.email],
            ['Phone', NUTRI_PARTNERS.phone],
          ]),
          partyBlock(theirRole, [
            ['Name', filled(buyer?.companyName) || c.companyName],
            ['Address', address(buyer)],
            ['VAT ID', filled(buyer?.vatId)],
            ['Represented by', person(buyer)],
            ['E-mail', filled(buyer?.email)],
            ['Phone', filled(buyer?.phone)],
          ]),
        ],
        columnGap: 20,
      },
      heading('Goods'),
      c.lines.length ? productTable : { text: 'No products.', color: GREY },
      heading('Delivery'),
      rows([
        ['Incoterms 2020', incoterm],
        ['Address', address(delivery)],
        ['Delivery date', from && to && to !== from ? `${from} – ${to}` : from || to],
        ['Contact', [person(delivery), filled(delivery?.contactPersonEmail), filled(delivery?.contactPersonPhone)].filter(Boolean).join(', ')],
        ['Instructions', filled(delivery?.instructions)],
      ]),
      heading('Payment'),
      rows([
        ['Terms', filled(pay?.paymentType)],
        ['Prepayment due', date(pay?.prepaymentDetails?.prepaymentDueDate)],
        ['Payment due', date(pay?.deferredPaymentDetails?.paymentDueDate)],
        ['Days from invoice', filled(pay?.deferredPaymentDetails?.daysFromInvoiceDate)],
        ['Factoring', pay?.usesFactoring ? 'Yes' : ''],
        ['Currency', c.currency],
        ['Notes', filled(pay?.additionalPaymentNotes)],
      ]),
      heading('Required documents'),
      { text: (c.requiredDocuments ?? []).map(filled).filter(Boolean).join(', ') || '–' },
      heading(terms),
      {
        text: `The ${terms} of ${NUTRI_PARTNERS.name}, attached to this contract, constitute an integral part of it. Matters not regulated by this contract and the ${terms} are governed by the provisions of the Polish Civil Code.`,
      },
      {
        columns: [
          signatureBox(`${ourRole} signature`, [NUTRI_PARTNERS.name, filled(c.representative)].filter(Boolean).join('\n'), c.signedByRepresentative ? 'Signed in the intranet' : ''),
          signatureBox(`${theirRole} signature`, filled(buyer?.companyName) || c.companyName, ''),
        ],
        columnGap: 40,
        margin: [0, 30, 0, 0],
        unbreakable: true,
      } as Content,
    ],
  };
}

/** Builds the PDF of an old contract and saves it as "<number>.pdf". */
export async function downloadArchivePdf(contract: ArchiveContract): Promise<void> {
  saveBlob(await buildPdf(null, (images) => archiveDocument(contract, images)), `${contract.id}.pdf`);
}
