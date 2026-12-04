import type { Expression } from 'typescript/ast';

import { answersLater, returnedBy } from './answers.ts';
import { framedWrittenFunctions } from './framed-at-methods.ts';
import { framedDescriptorFields } from './framed-created-values.ts';
import { framedSelectedMembers, framedSelectedValues } from './framed-forwarded-selections.ts';
import { constantOrigin } from './framed-sources.ts';
import type { ExpressionSelection } from './native-proto-selections.ts';

/** A property read invokes the installed getter. Its return expression is the source
 * at which the remainder of the property path is read. */
export function descriptorGetterSelections(
  entries: readonly ExpressionSelection[],
  tail: ExpressionSelection['keys'],
): readonly ExpressionSelection[] {
  const descriptors = new Set(entries.flatMap((entry) => descriptorsOf(entry)));
  const answers = new Set<Expression>();
  for (const source of descriptors) for (const answer of getterAnswers(source)) answers.add(answer);
  return [...answers].map((value) => ({ value, keys: tail }));
}

function getterAnswers(source: Expression): readonly Expression[] {
  const fields = framedDescriptorFields(constantOrigin(source) ?? source);
  if (fields === undefined || fields.has('value')) return [];
  const getter = fields.get('get');
  if (getter === undefined) return [];
  const functions = framedWrittenFunctions(getter);
  return functions?.flatMap((fn) => (answersLater(fn) ? [] : returnedBy(fn))) ?? [];
}

/** A plural definition selects the matching descriptor, or each written entry for an unknown key. */
function descriptorsOf(entry: ExpressionSelection): readonly Expression[] {
  let sources = [entry.value];
  for (const key of entry.keys) {
    const next = new Set<Expression>();
    for (const source of sources) {
      const selected =
        key === undefined
          ? framedSelectedMembers(source, [], entry.value)
          : framedSelectedValues(source, [key], entry.value);
      for (const member of selected) if (member.keys.length === 0) next.add(member.value);
    }
    sources = [...next];
  }
  return sources;
}
