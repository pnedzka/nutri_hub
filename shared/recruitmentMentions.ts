// "@Kacper" in a note about a candidate (30.12.2026, Paweł): the person gets a to-do and an e-mail. One reading for the
// server (who is told) and the form (whom it suggests, and whom it says will be told).

import { foldText } from './recruitment.js';

export interface Mentionable {
  id: string;
  name: string;
}

/** The name ends here: not in the middle of a word, and not an address like @kacper.pl. */
const ENDS = /^(?![\p{L}\p{N}_]|[.@-][\p{L}\p{N}])/u;
/** The @ starts a mention: not in the middle of a word or an e-mail address. */
const STARTS = /(^|[^\p{L}\p{N}._@-])$/u;

const firstNameOf = (name: string) => foldText(name).trim().split(/\s+/)[0] ?? '';

/** The ids of the people a text mentions: "@Kacper Rudolf", or "@Kacper" when only one of them has this first name. */
export function mentionedIn(text: string, people: readonly Mentionable[]): string[] {
  const folded = foldText(text);
  const found = new Set<string>();
  for (let at = folded.indexOf('@'); at >= 0; at = folded.indexOf('@', at + 1)) {
    if (!STARTS.test(folded.slice(Math.max(0, at - 2), at))) continue;
    const rest = folded.slice(at + 1);
    const says = (name: string) => Boolean(name) && rest.startsWith(name) && ENDS.test(rest.slice(name.length));
    const full = people.filter((p) => says(foldText(p.name).trim()));
    const hit = full.length ? full : people.filter((p) => says(firstNameOf(p.name)));
    if (hit.length === 1) found.add(hit[0].id);
  }
  return [...found];
}

/** What is being typed after the last @ before the caret: where the @ is and whom it may mean; null when nothing. */
export function mentionSuggestions<T extends Mentionable>(text: string, caret: number, people: readonly T[]): { at: number; people: T[] } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf('@');
  if (at < 0 || !STARTS.test(before.slice(Math.max(0, at - 2), at))) return null;
  const typed = foldText(before.slice(at + 1));
  if (/^\s|\n/.test(typed)) return null;
  const list = people.filter((p) => {
    const name = foldText(p.name).trim();
    return name !== typed && (name.startsWith(typed) || name.split(/\s+/).some((word) => word.startsWith(typed)));
  });
  return list.length ? { at, people: list } : null;
}
