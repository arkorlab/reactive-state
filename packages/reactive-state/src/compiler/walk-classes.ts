import type { ClassLikeDeclaration, Expression } from 'typescript/ast';

/**
 * The classes a value may name across the application's modules, as the walk under way finds them
 * (`cross-writes.ts`): what `species-answers.ts` reads of a class another module declares —
 * `helpers.Pick.from(items)` — where the module the value is written in does not show it.
 */

/** How a walk finds the classes a value may name. */
type ClassesOf = (value: Expression) => readonly ClassLikeDeclaration[];

/** How each walk under way finds classes, the innermost last. */
const FINDERS: ClassesOf[] = [];

/** What `run` answers, the walks within it finding the classes a value names as `classesOf` does. */
export function withClasses<Answer>(classesOf: ClassesOf, run: () => Answer): Answer {
  FINDERS.push(classesOf);
  try {
    return run();
  } finally {
    FINDERS.pop();
  }
}

/** The classes `value` may name, as the walk under way finds them; none outside a walk. */
export function classesRead(value: Expression): readonly ClassLikeDeclaration[] {
  return FINDERS.at(-1)?.(value) ?? [];
}
