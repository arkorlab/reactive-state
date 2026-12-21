import { readUntracked } from '../server/context.ts';

/**
 * What a render notes of a statement that reads the database's own clock or chance — of D1's
 * (`sqlite/clock.ts`) or PostgreSQL's (`clock-plans.ts`) — which answers otherwise with no commit
 * of any row it read: a render every visitor shares is the request's, as one whose code reads the
 * clock is, and shows the statement's head; a session's render is timed by the kind of read alone,
 * of no text of the statement, which may hold a value. And how many arguments a call of such a
 * function is given, of the tokens either judgement reads.
 */

/** How much of a statement the note of a shared render shows. */
const SHOWN = { characters: 80 } as const;

/** What a statement that reads the database's own clock or chance is, by name. */
const CLOCK_READ = "a statement that reads the database's own clock or chance";

/** Notes, in the render under way, that it ran `sql`, which reads the database's clock or chance. */
export function noteClockRead(sql: string): void {
  readUntracked(CLOCK_READ, `${CLOCK_READ} (\`${sql.slice(0, SHOWN.characters)}\`)`);
}

/**
 * How many arguments a call is given of `pieces`, the tokens of its text after its `(`, to its `)`:
 * one more than its commas outside parentheses of their own, of no comma a string holds.
 */
export function argumentsOf(pieces: readonly string[]): number {
  let depth = 0;
  let commas = 0;
  for (const piece of pieces) {
    switch (piece) {
      case '(': {
        depth += 1;
        break;
      }
      case ',': {
        commas += depth === 0 ? 1 : 0;
        break;
      }
      case ')': {
        if (depth === 0) return commas + 1;
        depth -= 1;
        break;
      }
      default:
    }
  }
  return commas + 1;
}
