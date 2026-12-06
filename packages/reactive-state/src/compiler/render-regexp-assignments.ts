import type { Identifier } from 'typescript/ast';

import type { AssignedFrameSource } from './framed-assignment-patterns.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedAssignedSources } from './framed-writes.ts';

/** Possible lexical assignments retain original selected values and their remaining member paths. */
export function regexpAssignments(name: Identifier): readonly AssignedFrameSource[] {
  return framedAssignedSources(name).flatMap((source) =>
    framedSelectedValues(source.value, source.keys, name),
  );
}
