import {
  type Expression,
  isAwaitExpression,
  isCallExpression,
  isIdentifier,
  isNewExpression,
  type Identifier,
  isVariableDeclaration,
} from 'typescript/ast';

import { eventMemberParameterInputs } from './event-parameter-selections.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { framedHeldValues } from './framed-held-members.ts';
import { framedNativeArguments } from './framed-native-arguments.ts';
import { framedSourceValues } from './framed-sources.ts';
import { initializerOf } from './framed.ts';
import { regexpArraySelections } from './render-regexp-array-source.ts';
import { regexpAssignments } from './render-regexp-assignments.ts';
import { regexpAwaitedValues, regexpAwaitedResolver } from './render-regexp-await-values.ts';
import { regexpBatchSelections } from './render-regexp-batch-selections.ts';
import { regexpCallbackInputs } from './render-regexp-callback-inputs.ts';
import { regexpConstructionSelections } from './render-regexp-construction-returns.ts';
import { regexpContinuationInputs } from './render-regexp-continuation-inputs.ts';
import { regexpEnumerationSelections } from './render-regexp-enumeration.ts';
import { regexpGroupedSelections } from './render-regexp-groupby.ts';
import { regexpHeldSelections } from './render-regexp-held-selections.ts';
import { regexpHelperSelections } from './render-regexp-helper-selections.ts';
import { regexpIndexedSelections } from './render-regexp-indexed.ts';
import { regexpIteratorSelections } from './render-regexp-iterator-sources.ts';
import { regexpMapGroupedSelections } from './render-regexp-map-grouped.ts';
import { regexpRevocableSelections } from './render-regexp-revocable.ts';
import { regexpTrySelections } from './render-regexp-try-selections.ts';

export { regexpMemberSelection } from './render-regexp-member-selection.ts';
export type { RegexpSelection } from './render-regexp-member-selection.ts';
import type { RegexpSelection } from './render-regexp-member-selection.ts';

/** Each possible selected source keeps the original residual path at its fulfillment boundary. */
export function regexpSelectionSources(
  value: Expression,
  keys: RegexpSelection['keys'],
): readonly RegexpSelection[] | undefined {
  const alternatives = isAwaitExpression(value)
    ? regexpAwaitedValues(value.expression)
    : (framedSourceValues(value) ?? []);
  if (alternatives === undefined) return undefined;
  const indexed = regexpIndexedSelections(value, keys);
  if (indexed === undefined) return undefined;
  const iterated = regexpIteratorSelections(value, keys);
  if (iterated === undefined) return undefined;
  const forwarded = isAwaitExpression(value) ? selectedContinuations(alternatives, keys) : [];
  if (forwarded === undefined) return undefined;
  const batch = isAwaitExpression(value) ? selectedBatches(alternatives, keys) : [];
  if (batch === undefined) return undefined;
  const array = selectedArrayAndConstruction(value, keys);
  if (array === undefined) return undefined;
  const revocable = isCallExpression(value) ? regexpRevocableSelections(value, keys) : [];
  if (revocable === undefined) return undefined;
  const held = regexpHeldSelections(value, keys);
  if (held === undefined) return undefined;
  const found: RegexpSelection[] = [
    ...revocable,
    ...held,
    ...indexed,
    ...array,
    ...batch,
    ...forwarded,
    ...iterated,
    ...alternatives.map((each) => ({ value: each, keys })),
  ];
  const identifier = isIdentifier(value) ? selectedIdentifier(value, keys) : [];
  if (identifier === undefined) return undefined;
  found.push(...identifier);
  const selected = regexpHelperSelections(value, keys);
  if (selected === undefined) return undefined;
  found.push(...selected);
  return found;
}

/** Native array and source construction paths retain independent original selections. */
function selectedArrayAndConstruction(
  value: Expression,
  keys: RegexpSelection['keys'],
): readonly RegexpSelection[] | undefined {
  const array = isCallExpression(value) ? regexpArraySelections(value, keys) : [];
  const constructed =
    isNewExpression(value) || isCallExpression(value)
      ? regexpConstructionSelections(value, keys)
      : [];
  const grouped = isCallExpression(value) ? regexpGroupedSelections(value, keys) : [];
  const mapGrouped = isCallExpression(value) ? regexpMapGroupedSelections(value, keys) : [];
  const enumerated = isCallExpression(value) ? regexpEnumerationSelections(value, keys) : [];
  return array === undefined ||
    constructed === undefined ||
    grouped === undefined ||
    mapGrouped === undefined ||
    enumerated === undefined
    ? undefined
    : [...array, ...constructed, ...grouped, ...mapGrouped, ...enumerated];
}

/** An inventoried unread holder has already resolved its whole assignments at this read. */
function selectedIdentifier(
  value: Identifier,
  keys: RegexpSelection['keys'],
): readonly RegexpSelection[] | undefined {
  const callbacks = regexpCallbackInputs(value);
  if (callbacks === undefined) return undefined;
  const binding = frameBindingOf(value)?.binding;
  const inventoried =
    keys.includes(undefined) && binding !== undefined && isVariableDeclaration(binding);
  const initial = initializerOf(value);
  const overwritten =
    initial !== undefined &&
    isCallExpression(initial) &&
    framedNativeArguments(initial, new Set(['Proxy.revocable'])) !== undefined &&
    !keys.includes(undefined) &&
    framedHeldValues(value, keys as readonly string[], value)?.initial === undefined;
  const found: RegexpSelection[] =
    inventoried || overwritten || initial === undefined ? [] : [{ value: initial, keys }];
  found.push(
    ...callbacks.map((source) => ({ value: source.value, keys: [...source.keys, ...keys] })),
    ...eventMemberParameterInputs(value).map((actual) => ({ value: actual, keys })),
  );
  if (!inventoried)
    found.push(
      ...regexpAssignments(value).map((assigned) => {
        return {
          value: assigned.value,
          keys: [...assigned.keys, ...keys],
        };
      }),
    );
  return found;
}

/** Awaited callback results apply written output selections before mapping their formal inputs. */
function selectedContinuations(
  alternatives: readonly Expression[],
  keys: RegexpSelection['keys'],
): readonly RegexpSelection[] | undefined {
  const found: RegexpSelection[] = [];
  for (const value of alternatives) {
    if (!isCallExpression(value)) continue;
    const values = regexpContinuationInputs(value, regexpAwaitedValues, keys);
    if (values === undefined) return undefined;
    found.push(...values.map((each) => ({ value: each, keys: [] })));
  }
  return found;
}

/** Awaited Promise.all output selections keep their element fulfillment boundary. */
function selectedBatches(
  alternatives: readonly Expression[],
  keys: RegexpSelection['keys'],
): readonly RegexpSelection[] | undefined {
  const found: RegexpSelection[] = [];
  const resolve = regexpAwaitedResolver();
  for (const value of alternatives) {
    if (!isCallExpression(value)) continue;
    const selected = regexpBatchSelections(value, keys, resolve);
    const tried = regexpTrySelections(value, keys, resolve);
    if (tried === undefined) return undefined;
    found.push(...tried);
    if (selected === undefined) return undefined;
    found.push(...selected);
  }
  return found;
}
