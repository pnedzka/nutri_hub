// The small part of Markdown the chat's answers use (shared/apexChat.ts): paragraphs, headings, bullet and numbered
// lists, tables and **bold**. Parsed into blocks that React renders as elements, never as HTML.

export type Inline = { text: string; bold: boolean };

export type Block =
  | { type: 'heading'; text: Inline[] }
  | { type: 'paragraph'; lines: Inline[][] }
  | { type: 'list'; ordered: boolean; items: Inline[][] }
  | { type: 'table'; head: Inline[][]; rows: Inline[][][] };

/** "a **b** c" → [{a}, {b, bold}, {c}]. */
export function inline(text: string): Inline[] {
  const parts: Inline[] = [];
  const re = /\*\*(.+?)\*\*/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) parts.push({ text: text.slice(last, m.index), bold: false });
    parts.push({ text: m[1], bold: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), bold: false });
  return parts.map((p) => ({ ...p, text: p.text.replace(/`/g, '') }));
}

const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => inline(c.trim()));
const isRule = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);

export function parseAnswer(text: string): Block[] {
  const lines = text.replace(/\r/g, '').split('\n');
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(line.trim());
    if (heading) {
      blocks.push({ type: 'heading', text: inline(heading[1]) });
      i++;
      continue;
    }
    if (line.trim().startsWith('|') && i + 1 < lines.length && isRule(lines[i + 1])) {
      const head = cells(line);
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith('|')) rows.push(cells(lines[i++]));
      blocks.push({ type: 'table', head, rows });
      continue;
    }
    const bullet = /^\s*[-*•]\s+(.*)$/;
    const numbered = /^\s*\d+[.)]\s+(.*)$/;
    if (bullet.test(line) || numbered.test(line)) {
      const ordered = !bullet.test(line);
      const re = ordered ? numbered : bullet;
      const items: Inline[][] = [];
      while (i < lines.length && re.test(lines[i])) items.push(inline(re.exec(lines[i++])![1]));
      blocks.push({ type: 'list', ordered, items });
      continue;
    }
    const paragraph: Inline[][] = [];
    while (i < lines.length && lines[i].trim() && !/^#{1,6}\s/.test(lines[i].trim()) && !/^\s*([-*•]|\d+[.)])\s+/.test(lines[i]) && !lines[i].trim().startsWith('|')) {
      paragraph.push(inline(lines[i++].trim()));
    }
    if (paragraph.length) blocks.push({ type: 'paragraph', lines: paragraph });
    else blocks.push({ type: 'paragraph', lines: [inline(lines[i++].trim())] });
  }
  return blocks;
}
