import { describe, expect, it } from 'vitest';

import { forbidden, requireUser } from '../src/server/index.ts';
import {
  boolean,
  checkValue,
  definitionOf,
  integer,
  MAX_TEXT_LENGTH,
  text,
} from '../src/server/schema.ts';

/**
 * What the module an application's own modules are written with (`./server`) checks of itself, of
 * no table the authority keeps: the session's user read outside the authority, `forbidden()`'s
 * refusal, the database the authority is given (`definitionOf`), and a field as `text()`,
 * `integer()` and `boolean()` declare it — as a follow declares a table's columns — with the values
 * it may hold (`checkValue`).
 */

describe('what an application reads inside the authority', () => {
  it('refuses the session’s user outside the authority', async () => {
    await expect(requireUser()).rejects.toThrow('requireUser is read in the authority alone');
  });

  it('refuses, as the authority’s own refusal, what `forbidden()` refuses', () => {
    expect(() => forbidden('Not yours.')).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN', message: 'Not yours.', status: 403 }),
    );
  });
});

describe('a database’s declaration', () => {
  it.each([
    ['text longer than any field holds', () => text({ maxLength: MAX_TEXT_LENGTH + 1 })],
    ['a default longer than the field', () => text({ default: 'abc', maxLength: 2 })],
    ['a minimum above the maximum', () => integer({ max: 1, min: 2 })],
    ['a default out of range', () => integer({ default: 5, max: 4 })],
    ['a boolean default that is no boolean', () => boolean({ default: 'yes' as never })],
  ])('refuses %s', (_, declare) => {
    expect(declare).toThrow(TypeError);
  });

  it('refuses, as the authority’s database, anything `database()` did not declare', () => {
    expect(() => definitionOf({} as never)).toThrow(TypeError);
  });
});

describe('what a field may hold', () => {
  const title = text({ maxLength: 5 });
  const done = boolean();
  const rank = integer({ max: 10, min: -10 });

  it.each([
    ['text within the length', title, 'abcde'],
    ['empty text', title, ''],
    ['false', done, false],
    ['an integer at the bottom of the range', rank, -10],
  ])('takes %s', (_, field, value) => {
    expect(checkValue(field, value)).toBeUndefined();
  });

  it.each([
    ['a number for text', title, 5, 'The value is not text.'],
    ['text longer than the field', title, 'abcdef', 'The text is longer than 5.'],
    ['a lone surrogate', title, '\u{D800}', 'The text is not well formed.'],
    ['a number for a boolean', done, 1, 'The value is not a boolean.'],
    ['a fraction', rank, 1.5, 'The value is not an integer.'],
    ['an integer out of range', rank, 11, 'The value is not between -10 and 10.'],
  ])('refuses %s', (_, field, value, why) => {
    expect(checkValue(field, value)).toBe(why);
  });
});
