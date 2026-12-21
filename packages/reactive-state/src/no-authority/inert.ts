/**
 * Whether a define of a bundler's reads nothing a module holds, which its plugin takes of a build
 * whose roots select their clients' props.
 */

/**
 * A member of an object a define's value is that reads nothing, though no JSON: `undefined`, or a
 * member of `globalThis` — as Vite writes the defines of `import.meta.env.*` into the object it
 * defines `import.meta.env` as, each value as it was given.
 */
const INERT_MEMBER = /:\s*(?:undefined|globalThis(?:\.[A-Za-z_$][\w$]*)*)(?=\s*[,}])/gu;

/**
 * Whether `value`, a define's, reads nothing a module holds: JSON, `undefined`, a member of
 * `globalThis`, or an object of members each of those — what no prop can be read through. A member
 * of another expression keeps an object from parsing, whatever stands in for the others, and the
 * stand-in, which neither adds nor takes away a quote, changes no string's bounds.
 */
export function inert(value: unknown): boolean {
  if (typeof value !== 'string') return true;
  if (value === 'undefined' || /^globalThis(?:\.[A-Za-z_$][\w$]*)*$/u.test(value)) return true;
  const json = value.trimStart().startsWith('{') ? value.replaceAll(INERT_MEMBER, ': null') : value;
  try {
    JSON.parse(json);
    return true;
  } catch {
    return false;
  }
}
