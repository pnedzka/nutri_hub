import { describe, expect, it } from 'vitest';
import { insertMention, mentionSuggestions, mentionedIn } from './recruitmentMentions';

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
  it('the longest full name wins', () => {
    const two = [{ id: 'a', name: 'Anna' }, { id: 'ak', name: 'Anna Kowal' }];
    expect(mentionedIn('@Anna Kowal co sądzisz?', two)).toEqual(['ak']);
    expect(mentionedIn('@Anna co sądzisz?', two)).toEqual(['a']);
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
  it('does not leave half of the old name behind', () => {
    expect(mentionSuggestions('@Marek Sales co', 3, people)).toBeNull();
    expect(insertMention('@Marek Sales co', 6, 0, 'Marek Sales')).toEqual({ text: '@Marek Sales co', caret: 13 });
    expect(insertMention('Hej @an co', 7, 4, 'Anna Nowak')).toEqual({ text: 'Hej @Anna Nowak co', caret: 16 });
  });
  it('stops after the name, a space or a new line', () => {
    for (const text of ['Hej @Marek Sales', 'Hej @Marek Sales co', 'a @ b', 'mail@an', '@an\nx', 'nic']) expect(names(text)).toBeNull();
  });
});
