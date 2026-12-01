import type { Expression, Identifier } from 'typescript/ast';

import { eventMemberParameterInputs } from './event-parameter-selections.ts';
import { initializerOf } from './framed.ts';
import { regexpAssignments } from './render-regexp-assignments.ts';
import { regexpCallbackMatches } from './render-regexp-callback-inputs.ts';
import { regexpDestructuredSources } from './render-regexp-destructured.ts';
import type { RegexpSelection } from './render-regexp-member-selection.ts';

interface SourceTest {
  readonly whole: (value: Expression) => boolean;
  readonly selected: (source: RegexpSelection) => boolean;
}

/** Identifier proofs keep callback, formal, selected, assigned and initial source order. */
export function regexpIdentifierMatches(name: Identifier, test: SourceTest): boolean {
  if (regexpCallbackMatches(name, test.selected)) return true;
  if (eventMemberParameterInputs(name).some((actual) => test.whole(actual))) return true;
  if (regexpDestructuredSources(name).some((source) => test.selected(source))) return true;
  if (regexpAssignments(name).some((source) => test.selected(source))) return true;
  const initial = initializerOf(name);
  return initial !== undefined && test.whole(initial);
}
