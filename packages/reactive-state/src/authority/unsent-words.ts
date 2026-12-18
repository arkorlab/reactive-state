import { jsonBudget, toJson } from '../runtime/json.ts';

/**
 * Where a value the authority refuses as no JSON (`unsentIn`) holds what JSON does not carry, and
 * what that is, in the words the copy a build of no authority makes of it says them by (`toJson`):
 * `rows[1].createdAt is an instance of Date`. The copy reads a value in the order the refusal's walk
 * does, and is made for a refusal's words alone: a value that is sent is read once, as before.
 */

/** What the words are of, as the copy names it. */
const SUBJECT = 'Its value';
/** The longest the words may be: past it, a path of a value that holds itself, they say nothing. */
const LONGEST = 400;

/**
 * The words, as a sentence to say after the refusal's own, a space before it: " Its value[1].at is an
 * instance of Date, which JSON does not carry as it is." Empty where the copy refuses nothing of
 * `value`, runs past the most one request carries before it does, or fails of the value's own code.
 */
export function whatNoJson(value: unknown): string {
  const budget = jsonBudget();
  try {
    toJson(value, SUBJECT, budget);
  } catch (error) {
    const isSaid =
      budget.remaining >= 0 &&
      error instanceof TypeError &&
      error.message.startsWith(SUBJECT) &&
      error.message.length <= LONGEST;
    return isSaid ? ` ${error.message}` : '';
  }
  return '';
}
