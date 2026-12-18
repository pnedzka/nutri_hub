// The packing list as a PDF, made in the browser with pdfmake like the contract (src/pages/contracts/pdf.ts). Layout
// after the usual practice for packing lists (exporter, buyer and consignee separately, Incoterms 2020 with the named
// place, place of loading, transport, and per line the CN code, origin, batch, packages, net and gross weight), so the
// carrier, the customs and the buyer's warehouse find what they need and it matches the CMR and the invoice.

import type { Content, TDocumentDefinitions } from 'pdfmake/interfaces';
import { INCOTERM_NAMES, countryName, formatCn, type Contract } from '../../../shared/contractsApi.ts';
import {
  TRANSPORT_NAMES,
  fmt,
  intraEu,
  packingIncoterms,
  lineNetKg,
  packagesText,
  packingTotals,
  type Address,
  type PackingList,
} from '../../../shared/packingList.ts';
import { NUTRI_PARTNERS, buildPdf, saveBlob } from './pdf';

const RED = '#CC1F1F';
const GREY = '#6B7280';
const LINE = '#E5E7EB';

const date = (iso: string) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '');
const shortDate = (iso: string) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
const kg = (n: number) => `${fmt(n, 2)} kg`;
const addressLines = (a: Pick<Address, 'street' | 'postalCode' | 'city' | 'country'>) =>
  [a.street, `${a.postalCode} ${a.city}`.trim(), a.country ? countryName(a.country) : ''].filter(Boolean);

function block(title: string, lines: string[]): Content {
  return {
    stack: [{ text: title.toUpperCase(), fontSize: 7.5, bold: true, color: GREY, margin: [0, 0, 0, 3] }, ...lines.filter(Boolean).map((l, i) => ({ text: l, bold: i === 0 }))],
  };
}

function pairs(rows: [string, string][]): Content {
  return {
    table: { widths: [105, '*'], body: rows.filter(([, v]) => v).map(([k, v]) => [{ text: k, color: GREY }, v]) },
    layout: 'noBorders',
  };
}

/** The document definition (exported for tests); `signature` is a data: URL of the signer's signature. */
export function packingListDocument(contract: Contract, pl: PackingList, images: { logo?: string; signature?: string }): TDocumentDefinitions {
  const d = pl.data;
  const { party, delivery } = contract.data;
  const issued = pl.status === 'issued';
  const totals = packingTotals(d);
  const pieces = (i: number) => contract.data.products[d.lines[i].contractLine]?.unit === 'PCS';

  const head = ['No.', 'Description of goods', 'CN code', 'Origin', 'Batch / dates', 'Packages', 'Net weight', 'Gross weight'];
  const goods: Content = {
    table: {
      headerRows: 1,
      dontBreakRows: true,
      widths: [14, '*', 46, 34, 78, 62, 52, 52],
      body: [
        head.map((t, i) => ({ text: t, bold: true, fontSize: 7.5, alignment: i >= 5 ? 'right' : 'left', fillColor: '#F5F5F5' })),
        ...d.lines.map((l, i) => [
          `${i + 1}`,
          l.name,
          formatCn(l.cnCode),
          l.origin,
          {
            stack: [
              l.batch ? `Lot ${l.batch}` : '',
              l.productionDate ? { text: `Prod. ${shortDate(l.productionDate)}`, fontSize: 7, color: GREY } : '',
              l.bestBefore ? { text: `BBD ${shortDate(l.bestBefore)}`, fontSize: 7, color: GREY } : '',
            ].filter(Boolean),
          },
          {
            stack: [
              packagesText(l.packages, l.packageType),
              { text: `× ${fmt(l.netPerPackageKg, 3)} kg${pieces(i) && l.piecesPerPackage > 0 ? ` (${fmt(l.piecesPerPackage, 0)} pcs)` : ''}`, fontSize: 7, color: GREY },
            ],
            alignment: 'right',
          },
          { text: kg(lineNetKg(l)), alignment: 'right' },
          { text: kg(l.grossKg), alignment: 'right' },
        ]),
        [
          { text: 'Total goods', bold: true, colSpan: 5 },
          '',
          '',
          '',
          '',
          { text: `${fmt(totals.packages, 0)} pkgs`, bold: true, alignment: 'right' },
          { text: kg(totals.netKg), bold: true, alignment: 'right' },
          { text: kg(totals.goodsGrossKg), bold: true, alignment: 'right' },
        ],
      ],
    },
    layout: { hLineColor: () => LINE, vLineColor: () => LINE, paddingTop: () => 3, paddingBottom: () => 3, paddingLeft: () => 3, paddingRight: () => 3 },
    fontSize: 8,
  } as Content;

  const p = d.pallets;
  const palletText = p.count > 0 ? `${fmt(p.count, 0)} × ${fmt(p.lengthCm, 0)} × ${fmt(p.widthCm, 0)} × ${fmt(p.heightCm, 0)} cm, ${kg(p.weightKg)} (empty pallets)` : 'None (loose packages)';

  const t = d.transport;
  const inco = packingIncoterms(d, delivery);
  const signatureBox = (title: string, lines: string[], image?: string): Content => ({
    stack: [
      { text: title, bold: true },
      image ? { image, fit: [150, 55], margin: [0, 6, 0, 0] } : { text: ' ', margin: [0, 26, 0, 26] },
      { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 200, y2: 0, lineWidth: 0.5, lineColor: GREY }] },
      ...lines.filter(Boolean).map((l): Content => ({ text: l, color: GREY, margin: [0, 2, 0, 0] })),
    ],
  });

  return {
    pageSize: 'A4',
    pageMargins: [36, 36, 36, 46],
    info: { title: `Packing list ${pl.id}`, author: NUTRI_PARTNERS.name },
    watermark: issued ? undefined : { text: 'DRAFT', color: RED, opacity: 0.08, bold: true },
    defaultStyle: { font: 'Roboto', fontSize: 9, lineHeight: 1.2 },
    styles: { h1: { fontSize: 16, bold: true }, h2: { fontSize: 10.5, bold: true, color: RED } },
    footer: (page, pages) => ({ text: `${pl.id} · contract ${contract.id} · page ${page} of ${pages}`, alignment: 'center', color: GREY, fontSize: 8 }),
    content: [
      {
        columns: [
          images.logo ? { image: images.logo, width: 130 } : { text: 'Nutri Partners', bold: true, fontSize: 14 },
          {
            stack: [
              { text: 'PACKING LIST', style: 'h1' },
              `No. ${pl.id}`,
              `Date of shipment: ${date(d.shipmentDate)}`,
              `Contract: ${contract.id}`,
            ],
            alignment: 'right',
          },
        ],
      },
      {
        columns: [
          block('Shipper / exporter', [
            NUTRI_PARTNERS.name,
            NUTRI_PARTNERS.street,
            `${NUTRI_PARTNERS.postalCode} ${NUTRI_PARTNERS.city}, ${NUTRI_PARTNERS.country}`,
            `VAT ID ${NUTRI_PARTNERS.vatId}`,
            `EORI ${NUTRI_PARTNERS.eori}`,
            NUTRI_PARTNERS.phone,
          ]),
          block('Buyer', [party.companyName, ...addressLines(party), party.vatId ? `VAT ID ${party.vatId}` : '']),
          d.pickup
            ? block('Consignee', [d.consignee.name, 'Collected by the buyer from the place of loading', ...addressLines(d.consignee), d.consignee.contact])
            : block('Consignee (delivery address)', [d.consignee.name, ...addressLines(d.consignee), d.consignee.contact]),
        ],
        columnGap: 16,
        margin: [0, 16, 0, 0],
      },
      { text: 'Shipment', style: 'h2', margin: [0, 14, 0, 4] },
      {
        columns: [
          pairs([
            ['Incoterms 2020', `${inco.term} ${inco.place} – ${INCOTERM_NAMES[inco.term as keyof typeof INCOTERM_NAMES] ?? ''}${d.pickup ? ' (collected by the buyer)' : ''}`],
            ['Place of loading', [d.loading.name, ...addressLines(d.loading)].filter(Boolean).join(', ')],
            ['Country of destination', d.consignee.country ? countryName(d.consignee.country) : ''],
            ['Invoice no.', d.invoiceNo],
            ['Proforma no.', d.proformaNo],
            ["Buyer's order no.", d.customerOrderNo],
            ['Our order no.', contract.enovaOrder ?? ''],
          ]),
          pairs([
            ['Transport', d.pickup ? `Collected by the buyer (${TRANSPORT_NAMES[t.mode].toLowerCase()})` : TRANSPORT_NAMES[t.mode]],
            ['Carrier', t.carrier],
            ['Vehicle / trailer', [t.vehiclePlate, t.trailerPlate].filter(Boolean).join(' / ')],
            ['Driver', t.driver],
            [t.mode === 'air' ? 'Air waybill' : t.mode === 'sea' ? 'Bill of lading' : t.mode === 'courier' ? 'Tracking no.' : 'CMR / document no.', t.documentNo],
            ['SENT / e-Transport', t.monitoringNo],
          ]),
        ],
        columnGap: 16,
      },
      { text: 'Goods', style: 'h2', margin: [0, 14, 0, 4] },
      goods,
      {
        columns: [
          pairs([
            ['Pallets', palletText],
            ['Volume', totals.volumeM3 !== null ? `${fmt(totals.volumeM3, 2)} m³` : ''],
            ['Shipping marks', d.marks],
          ]),
          {
            table: {
              widths: ['*', 'auto'],
              body: [
                [{ text: 'Packages', color: GREY }, { text: d.lines.map((l) => packagesText(l.packages, l.packageType)).join(' + '), alignment: 'right' }],
                [{ text: 'Total net weight', color: GREY }, { text: kg(totals.netKg), alignment: 'right' }],
                [{ text: 'Total gross weight', bold: true }, { text: kg(totals.grossKg), bold: true, alignment: 'right' }],
              ],
            },
            layout: 'noBorders',
            width: 220,
          },
        ],
        columnGap: 16,
        margin: [0, 8, 0, 0],
      },
      ...(d.notes ? [{ text: 'Notes', style: 'h2', margin: [0, 12, 0, 4] } as Content, { text: d.notes } as Content] : []),
      ...(intraEu(d)
        ? [{ text: 'Intra-Community supply of goods (Art. 138 of Directive 2006/112/EC).', fontSize: 8, color: GREY, margin: [0, 10, 0, 0] } as Content]
        : []),
      { text: 'We certify that the goods described above are packed and marked as stated in this packing list.', margin: [0, 14, 0, 0] },
      {
        columns: [
          signatureBox('Prepared by', [pl.preparedBy.name, shortDate(pl.updatedAt || pl.createdAt)]),
          signatureBox(
            `For ${NUTRI_PARTNERS.name}`,
            issued && pl.signedBy ? [[pl.signedBy.name, pl.signedBy.title].filter(Boolean).join(' – '), shortDate(pl.signedBy.at)] : ['Not signed yet'],
            issued ? images.signature : undefined,
          ),
        ],
        columnGap: 40,
        margin: [0, 20, 0, 0],
        unbreakable: true,
      } as Content,
    ],
  };
}

export async function downloadPackingListPdf(contract: Contract, pl: PackingList, signatureUrl: string | null): Promise<void> {
  const blob = await buildPdf(pl.status === 'issued' ? signatureUrl : null, (images) => packingListDocument(contract, pl, images));
  saveBlob(blob, `${pl.id}.pdf`);
}
