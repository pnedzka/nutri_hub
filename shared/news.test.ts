import { describe, expect, it } from 'vitest';
import { blocks, checkSchedule, COMMENT_IMAGES_MAX, commentImagePath, excerpt, inline, paragraphs, parseImages, plainText, segments } from './news';

const id = '0b6f4b7e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';
const other = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';

describe('checkSchedule', () => {
  const now = new Date('2026-12-23T18:00:00Z');
  it('takes a later time', () => {
    expect(checkSchedule('2027-01-10T10:00:00+01:00', now)).toEqual({ at: '2027-01-10T09:00:00.000Z' });
  });
  it('refuses the past, more than a year ahead and what is not a time', () => {
    expect(checkSchedule('2026-12-23T18:00:00Z', now)).toHaveProperty('problem');
    expect(checkSchedule('2028-01-10T09:00:00Z', now)).toHaveProperty('problem');
    for (const value of ['', 'tomorrow', 5, undefined]) expect(checkSchedule(value, now)).toHaveProperty('problem');
  });
});

describe('parseImages', () => {
  it('accepts paths the server issued', () => {
    expect(parseImages([{ path: `news/${id}/${other}.jpg`, width: 1200, height: 800 }])).toEqual([{ path: `news/${id}/${other}.jpg`, width: 1200, height: 800 }]);
    expect(parseImages([])).toEqual([]);
  });

  it('rejects other paths, bad sizes and duplicates', () => {
    expect(parseImages([{ path: `../secret/${id}.jpg`, width: 1, height: 1 }])).toBeNull();
    expect(parseImages([{ path: `news/${id}/${other}.gif`, width: 1, height: 1 }])).toBeNull();
    expect(parseImages([{ path: `news/${id}/${other}.jpg`, width: 0, height: 1 }])).toBeNull();
    const image = { path: `news/${id}/${other}.jpg`, width: 1, height: 1 };
    expect(parseImages([image, image])).toBeNull();
    expect(parseImages('x')).toBeNull();
  });
});

describe('parseImages for comments', () => {
  const mine = commentImagePath(id);
  const photo = (owner: string, file = other) => ({ path: `news/comments/${owner}/${file}.jpg`, width: 800, height: 600 });

  it('accepts only photos the author uploaded, up to the limit', () => {
    expect(parseImages([photo(id)], mine, COMMENT_IMAGES_MAX)).toEqual([photo(id)]);
    // Someone else's comment photo, a post's photo or another type is refused.
    expect(parseImages([photo(other)], mine, COMMENT_IMAGES_MAX)).toBeNull();
    expect(parseImages([{ path: `news/${id}/${other}.jpg`, width: 1, height: 1 }], mine, COMMENT_IMAGES_MAX)).toBeNull();
    expect(parseImages([{ ...photo(id), path: `news/comments/${id}/${other}.png` }], mine, COMMENT_IMAGES_MAX)).toBeNull();
    const many = Array.from({ length: COMMENT_IMAGES_MAX + 1 }, (_, i) => photo(id, other.slice(0, -1) + i.toString(16)));
    expect(parseImages(many.slice(0, COMMENT_IMAGES_MAX), mine, COMMENT_IMAGES_MAX)).toHaveLength(COMMENT_IMAGES_MAX);
    expect(parseImages(many, mine, COMMENT_IMAGES_MAX)).toBeNull();
  });

  it('a post does not take comment photos', () => {
    expect(parseImages([photo(id)])).toBeNull();
  });
});

describe('excerpt', () => {
  it('keeps short text and cuts long text at a word', () => {
    expect(excerpt('Hello\n\nworld')).toBe('Hello world');
    expect(excerpt('Our summer party was a great success, thank you all', 30)).toBe('Our summer party was a great…');
  });
});

describe('segments and paragraphs', () => {
  it('finds links without trailing punctuation', () => {
    expect(segments('See https://nutripartners.co/news, thanks.')).toEqual([
      { text: 'See ' },
      { url: 'https://nutripartners.co/news' },
      { text: ', thanks.' },
    ]);
  });

  it('splits paragraphs at blank lines and keeps line breaks', () => {
    expect(paragraphs('First line\nsecond line\n\n\nNext paragraph')).toEqual([
      [[{ text: 'First line' }], [{ text: 'second line' }]],
      [[{ text: 'Next paragraph' }]],
    ]);
  });

  it('never produces HTML', () => {
    expect(paragraphs('<script>alert(1)</script>')).toEqual([[[{ text: '<script>alert(1)</script>' }]]]);
  });
});

describe('formatting of posts', () => {
  it('reads bold, italic and links on a line', () => {
    expect(inline('A **bold** and _italic_ word, [our site](https://nutripartners.co) or https://x.co/a_b.')).toEqual([
      { text: 'A ' },
      { text: 'bold', bold: true },
      { text: ' and ' },
      { text: 'italic', italic: true },
      { text: ' word, ' },
      { url: 'https://nutripartners.co', label: 'our site' },
      { text: ' or ' },
      { url: 'https://x.co/a_b', label: 'https://x.co/a_b' },
      { text: '.' },
    ]);
  });

  it('leaves unclosed marks and snake_case alone', () => {
    expect(inline('2 ** 3 and file_name_here')).toEqual([{ text: '2 ** 3 and file_name_here' }]);
  });

  it('splits the body into headings, lists, rules and paragraphs', () => {
    expect(blocks('## Hello\nFirst line\nsecond line\n\n- one\n* two\n---\nEnd')).toEqual([
      { type: 'heading', level: 2, content: [{ text: 'Hello' }] },
      { type: 'paragraph', lines: [[{ text: 'First line' }], [{ text: 'second line' }]] },
      { type: 'list', items: [[{ text: 'one' }], [{ text: 'two' }]] },
      { type: 'rule' },
      { type: 'paragraph', lines: [[{ text: 'End' }]] },
    ]);
    expect(blocks('### Small')).toEqual([{ type: 'heading', level: 3, content: [{ text: 'Small' }] }]);
  });

  it('never produces HTML and strips marks for excerpts', () => {
    expect(blocks('<b>x</b>')).toEqual([{ type: 'paragraph', lines: [[{ text: '<b>x</b>' }]] }]);
    expect(plainText('## Title\n\nSome **bold** [link](https://a.co)\n- item')).toBe('Title\n\nSome bold link\n\nitem');
    expect(excerpt('## Big news\n\n**Hello** everyone')).toBe('Big news Hello everyone');
  });
});
