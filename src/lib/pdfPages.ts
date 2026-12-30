// A PDF drawn page by page on canvases (the CV on a candidate's card, 30.12.2026). Browsers on phones show only the
// first page of a PDF put in a page, or nothing at all, so pdfjs-dist draws it. The legacy build also works in older
// Safari; it is loaded only when a PDF is shown.

/** The fonts and decoders pdf.js asks for by name (scanned pages, fonts missing from the file), as files of the app. */
const ASSETS = Object.fromEntries(
  Object.entries({
    ...import.meta.glob<string>('/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}', { query: '?url', import: 'default', eager: true }),
    ...import.meta.glob<string>('/node_modules/pdfjs-dist/wasm/{jbig2,openjpeg,qcms_bg}.wasm', { query: '?url', import: 'default', eager: true }),
  }).map(([path, url]) => [path.split('/').pop()!, url]),
);

class AssetFactory {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const url = ASSETS[filename];
    const response = url ? await fetch(url) : null;
    if (!response?.ok) throw new Error(`pdf.js file ${filename} is missing`);
    return new Uint8Array(await response.arrayBuffer());
  }
}

/** Pages drawn at most: a CV is short, and every page takes memory on a phone. */
export const MAX_PAGES = 12;
const MAX_WIDTH = 1600;

export interface DrawnPdf {
  /** All pages of the file; at most MAX_PAGES are drawn. */
  pages: number;
}

/** Draws the PDF into `holder`, one canvas a page. Aborting stops it and frees the file. */
export async function drawPdf(data: Uint8Array, holder: HTMLElement, name: string, signal: AbortSignal): Promise<DrawnPdf> {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')]);
  signal.throwIfAborted();
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data, BinaryDataFactory: AssetFactory, useWorkerFetch: false });
  const stop = () => void task.destroy();
  signal.addEventListener('abort', stop, { once: true });
  try {
    const file = await task.promise;
    const width = Math.min(MAX_WIDTH, Math.max(holder.clientWidth, 320) * Math.min(window.devicePixelRatio || 1, 2));
    holder.replaceChildren();
    for (let n = 1; n <= Math.min(file.numPages, MAX_PAGES); n++) {
      const page = await file.getPage(n);
      signal.throwIfAborted();
      const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.className = 'block w-full bg-white shadow-sm';
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', `${name}, page ${n} of ${file.numPages}`);
      holder.append(canvas);
      await page.render({ canvas, viewport }).promise;
      page.cleanup();
    }
    return { pages: file.numPages };
  } finally {
    signal.removeEventListener('abort', stop);
    await task.destroy();
  }
}
