import { describe, expect, it } from 'vitest';
import { mentionSuggestions, mentionedIn } from './recruitmentMentions';

const people = [
  { id: 'l', name: 'Łucja Leśna' },
  { id: 'a1', name: 'Anna Nowak' },
  { id: 'a2', name: 'Anna Kowal' },
  { id: 'm', name: 'Marek Sales' },
];

describe('mentionedIn', () => {
  it('finds a first name, a full name, with or without Polish letters', () => {
    expect(mentionedIn('@Łucja co myślisz? (@marek)', people)).toEqual(['l', 'm']);
    expect(mentionedIn('@lucja lesna, @Anna Kowal: zerknijcie', people)).toEqual(['l', 'a2']);
  });
  it('does not guess between two people, nor take e-mail addresses or longer words', () => {
    expect(mentionedIn('@Anna zerknij', people)).toEqual([]);
    expect(mentionedIn('jan@marek.pl, @marek.pl, @Marekowi, x@Marek', people)).toEqual([]);
    expect(mentionedIn('@Marek. @Marek', people)).toEqual(['m']);
  });
});

describe('mentionSuggestions', () => {
  const names = (text: string) => mentionSuggestions(text, text.length, people)?.people.map((p) => p.name) ?? null;
  it('suggests while a name is typed', () => {
    expect(names('Hej @')).toHaveLength(4);
    expect(names('Hej @an')).toEqual(['Anna Nowak', 'Anna Kowal']);
    expect(names('Hej @les')).toEqual(['Łucja Leśna']);
    expect(mentionSuggestions('Hej @an', 7, people)?.at).toBe(4);
  });
  it('stops after the name, a space or a new line', () => {
    for (const text of ['Hej @Marek Sales', 'Hej @Marek Sales co', 'a @ b', 'mail@an', '@an\nx', 'nic']) expect(names(text)).toBeNull();
  });
});
