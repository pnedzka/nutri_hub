// The handover card ("Protokół przekazania sprzętu", Paweł 27.12.2026), made in the browser like the contracts. In
// Polish: it is printed and signed by both sides. The statement is a draft of 27.12.2026, waiting for Paweł's word.

import type { Content, TDocumentDefinitions } from 'pdfmake/interfaces';
import { ACCESSORIES, splitAccessories, TYPE_NAMES_PL, type Equipment } from '../../../shared/onboarding.ts';
import { buildPdf, NUTRI_PARTNERS, saveBlob } from '../contracts/pdf';

export interface HandoverCard {
  person: string;
  jobTitle: string | null;
  /** The day of the handover; null = left blank, to be written by hand. */
  date: string | null;
  items: Pick<Equipment, 'type' | 'model' | 'serial' | 'code'>[];
  accessories: string;
  remarks: string;
}

const GREY = '#6B7280';
const RED = '#CC1F1F';
const heading = (text: string): Content => ({ text, style: 'h2', margin: [0, 16, 0, 6] });
const blank = (count: number): Content => ({ canvas: Array.from({ length: count }, (_, i) => ({ type: 'line' as const, x1: 0, y1: 18 * (i + 1), x2: 515, y2: 18 * (i + 1), lineWidth: 0.5, lineColor: '#D1D5DB' })) });

/** Every accessory with a box, ticked or left to tick by hand; the rest below, or a line for it. */
function accessories(saved: string): Content[] {
  const { ticked, other } = splitAccessories(saved);
  const box = ({ pl }: (typeof ACCESSORIES)[number]): Content => ({
    columns: [
      {
        width: 14,
        canvas: [
          { type: 'rect', x: 0, y: 1.5, w: 9, h: 9, lineWidth: 0.7, lineColor: GREY },
          ...(ticked.includes(pl) ? [{ type: 'polyline' as const, points: [{ x: 1.8, y: 6 }, { x: 3.9, y: 8.4 }, { x: 7.4, y: 3.4 }], lineWidth: 1.3, lineColor: RED }] : []),
        ],
      },
      { width: '*', text: pl },
    ],
    margin: [0, 0, 0, 5],
  });
  const column = (n: number): Content => ({ stack: ACCESSORIES.filter((_, i) => i % 4 === n).map(box) });
  return [{ columns: [0, 1, 2, 3].map(column) }, other ? { text: `Inne: ${other}` } : { text: 'Inne: ...............................................................................' }];
}

/** The document definition (exported for tests). */
export function handoverDocument(card: HandoverCard, images: { logo?: string }): TDocumentDefinitions {
  const signature = (title: string, name: string): Content => ({
    stack: [
      { text: title, bold: true, margin: [0, 0, 0, 44] },
      { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 200, y2: 0, lineWidth: 0.5, lineColor: GREY }] },
      { text: name, color: GREY, margin: [0, 3, 0, 0] },
    ],
  });
  return {
    pageSize: 'A4',
    pageMargins: [40, 40, 40, 50],
    info: { title: `Protokół przekazania sprzętu: ${card.person}`, author: NUTRI_PARTNERS.name },
    defaultStyle: { font: 'Roboto', fontSize: 10, lineHeight: 1.25 },
    styles: { h1: { fontSize: 16, bold: true }, h2: { fontSize: 11, bold: true, color: RED } },
    footer: (page, pages) => ({ text: `${NUTRI_PARTNERS.name} · strona ${page} z ${pages}`, alignment: 'center', color: GREY, fontSize: 8 }),
    content: [
      images.logo ? { image: images.logo, width: 130 } : { text: 'Nutri Partners', bold: true, fontSize: 14 },
      { text: 'Protokół przekazania sprzętu', style: 'h1', margin: [0, 20, 0, 10] },
      {
        table: {
          widths: [110, '*'],
          body: [
            [{ text: 'Przekazujący', color: GREY }, NUTRI_PARTNERS.name],
            [{ text: 'Pracownik', color: GREY }, [card.person, card.jobTitle].filter(Boolean).join(', ')],
            [{ text: 'Data przekazania', color: GREY }, card.date ? card.date.split('-').reverse().join('.') : '.................................'],
          ],
        },
        layout: 'noBorders',
      },
      heading('Przekazany sprzęt'),
      {
        table: {
          headerRows: 1,
          widths: ['auto', '*', 'auto', 'auto'],
          body: [
            ['Rodzaj', 'Model', 'Numer seryjny', 'Kod z naklejki'].map((text) => ({ text, bold: true, fillColor: '#F5F5F5' })),
            // A missing serial number is left blank, to be copied from the device.
            ...card.items.map((i) => [TYPE_NAMES_PL[i.type], i.model, i.serial ?? '', i.code ?? '']),
          ],
        },
        layout: { hLineColor: () => '#E5E7EB', vLineColor: () => '#E5E7EB', paddingTop: () => 5, paddingBottom: () => 5 },
      } as Content,
      heading('Akcesoria'),
      ...accessories(card.accessories),
      heading('Uwagi (stan sprzętu, uszkodzenia)'),
      card.remarks ? { text: card.remarks } : blank(3),
      heading('Oświadczenie pracownika'),
      {
        ul: [
          'Potwierdzam odbiór wymienionego sprzętu i jego zgodność z opisem.',
          'Sprzęt jest własnością firmy i służy do pracy. Zobowiązuję się dbać o niego i od razu zgłaszać awarię, uszkodzenie lub utratę.',
          'Zwrócę sprzęt po zakończeniu współpracy lub na prośbę firmy. Przed zwrotem wyloguję z urządzeń swoje konto Apple.',
        ],
      },
      { columns: [signature('Przekazujący', NUTRI_PARTNERS.name), signature('Pracownik', card.person)], columnGap: 40, margin: [0, 36, 0, 0], unbreakable: true } as Content,
    ],
  };
}

/** Without Polish letters: some systems replace the whole name of such a file with "download". */
const plain = (name: string) => name.replace(/ł/g, 'l').replace(/Ł/g, 'L').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export async function downloadHandoverCard(card: HandoverCard): Promise<void> {
  saveBlob(await buildPdf(null, (images) => handoverDocument(card, images)), `Protokol przekazania sprzetu ${plain(card.person)}.pdf`);
}
