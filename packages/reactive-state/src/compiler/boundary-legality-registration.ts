import { isJsxElement } from 'typescript/ast';

import {
  type LegalityContext,
  type PlanReading,
  type Violation,
  violationOf,
} from './boundary-legality-reading.ts';
import type { PlanContext } from './boundary-plan.ts';
import { type ClientExtraction, type PrivateClient, returnedMarkup } from './client-subtree.ts';
import { controlledFields } from './controlled-fields.ts';
import { type DirectClientInput, directClientInput } from './direct-state-inputs.ts';
import { editorFields } from './editor-fields.ts';
import { textPropCandidates } from './jsx-text-props.ts';
import { readOnce } from './read-once.ts';
import { readOnlyTail } from './read-only-tail.ts';

/**
 * The registration of a plan (`boundary-legality.ts`): where the plan has the host register its
 * client with a narrower input than the part (`BoundaryPlan.direct`), the client is the entry the
 * host renders — of no view, the unit of the whole return, exported by default — handed that input,
 * and the input is one today's compile registers the component's client with
 * (`directClientInput`), of a shape today's planners give the host's client of the whole return: no
 * shape of its own, the fields of its root (`controlledFields`, `editorFields`), or a row's
 * read-only tail (`readOnlyTail`). The host hands a client so registered that input alone, which
 * reads nothing else of the part.
 */

/** The shapes today's planners give the host's client of the whole return of `context`'s. */
function shapesOf(context: PlanContext): readonly (ClientExtraction | PrivateClient | undefined)[] {
  const { component, sides } = context;
  const root = returnedMarkup(component);
  if (root === undefined) return [undefined];
  const tail = readOnlyTail(component, sides, root);
  const shapes: (ClientExtraction | PrivateClient | undefined)[] = [
    undefined,
    tail && { kind: 'private', tail },
  ];
  if (isJsxElement(root)) {
    const texts = textPropCandidates(component, sides, root);
    shapes.push(
      controlledFields(root, component, sides) ?? editorFields(root, component, sides, texts),
    );
  }
  return shapes;
}

/** The inputs today's compile registers the client of `context`'s component with, of any shape. */
const registrationsOf = readOnce((context: LegalityContext): ReadonlySet<DirectClientInput> => {
  const { component, sides } = context;
  return new Set(
    shapesOf(context).flatMap((shape) => directClientInput(component, sides, shape) ?? []),
  );
});

/** The violations of the input the host registers the plan's client with. */
export function registrationViolations(reading: PlanReading): readonly Violation[] {
  const { context, plan } = reading;
  const { direct } = plan;
  if (direct === undefined) return [];
  const entry = plan.units.find((unit) => unit.parent === undefined && unit.at === 'return');
  const found: Violation[] = [];
  const exported = entry?.exported;
  if (plan.view !== undefined || exported?.names.includes('default') !== true) {
    const reason = `is registered with \`${direct}\`, though the host renders no entry of it`;
    found.push(violationOf('registration', undefined, undefined, reason));
  } else if (exported.input.kind !== direct) {
    const reason = `is registered with \`${direct}\`, though handed \`${exported.input.kind}\``;
    found.push(violationOf('registration', entry?.id, undefined, reason));
  }
  if (!registrationsOf(context).has(direct)) {
    const reason = `is registered with \`${direct}\`, which today's compile registers it with not`;
    found.push(violationOf('registration', entry?.id, context.component.declaration, reason));
  }
  return found;
}
