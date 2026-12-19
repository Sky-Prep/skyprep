import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { canonicalBook } from './bibleBooks';

function bookNames(file: string): string[] {
  const data = JSON.parse(readFileSync(file, 'utf8')) as { books: { name: string }[] };
  return data.books.map((book) => book.name);
}

describe('bible book names', () => {
  it('maps every English and Cebuano book to the same canonical name', () => {
    const english = bookNames('public/bible/kjv.json');
    const cebuano = bookNames('public/bible/ceb.json');
    expect(english).toHaveLength(66);
    expect(cebuano).toHaveLength(66);
    for (let index = 0; index < english.length; index += 1) {
      expect(canonicalBook(english[index])).toBe(english[index]);
      expect(canonicalBook(cebuano[index])).toBe(english[index]);
    }
  });

  it('accepts common Psalm aliases and preserves unknown names', () => {
    expect(canonicalBook('Psalm')).toBe('Psalms');
    expect(canonicalBook('ps')).toBe('Psalms');
    expect(canonicalBook('MGA SALMO')).toBe('Psalms');
    expect(canonicalBook('Not a book')).toBe('Not a book');
  });
});
