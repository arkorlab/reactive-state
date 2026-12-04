import {
  type Expression,
  type GetAccessorDeclaration,
  type Identifier,
  type Node,
  type ObjectLiteralExpression,
  isArrowFunction,
  isClassDeclaration,
  isClassExpression,
  isExpression,
  isGetAccessorDeclaration,
  isFunctionLikeDeclaration,
  isFunctionExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isVariableDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedAssignedSources } from './framed-writes.ts';
import { answersOf } from './kept-code.ts';
import {
  type ExpressionSelection,
  MAX_NODE_VISITS,
  MAX_SELECTION_KEYS,
} from './native-proto-selections.ts';
import { receiverSources } from './receiver-sources.ts';
import { useOf } from './uses.ts';
import { membersOff } from './write-await-selections.ts';
import { memberName } from './write-member-names.ts';

interface ReceiverInput extends ExpressionSelection {
  readonly owner: ObjectLiteralExpression | undefined;
}

interface GetterStep extends ReceiverInput {
  readonly previous?: GetterStep;
}

/** Written this-member settlements retain the original object member candidates. */
export function objectThisInputs(
  owner: ObjectLiteralExpression,
  answer: Expression,
): readonly Expression[] {
  const pending: GetterStep[] = [{ owner, value: answer, keys: [] }];
  const seen = new Map<Expression, Set<string>>();
  const found: Expression[] = [];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const selected = membersOff(next.value, []);
    if (selected.of.kind !== SyntaxKind.ThisKeyword || next.owner === undefined) continue;
    const keys = [...selected.keys, ...next.keys];
    if (keys.length === 0 || growingCycle(next) || !unseenInput(next.value, keys, seen)) continue;
    for (const input of receiverInputs(next.owner, keys)) {
      if (input.keys.length === 0) found.push(input.value);
      pending.push({ ...input, previous: next });
    }
  }
  return found;
}

/** Limit a getter that repeatedly adds to its remaining path on the same branch. */
function growingCycle(step: GetterStep): boolean {
  let visits = 0;
  for (let prior = step.previous; prior !== undefined; prior = prior.previous) {
    if (prior.value !== step.value || prior.keys.length > step.keys.length) continue;
    visits += 1;
    if (visits >= MAX_NODE_VISITS || step.keys.length > MAX_SELECTION_KEYS) return true;
  }
  return false;
}

/** Different branches can reach the same getter with different fields still to read. */
function unseenInput(
  value: Expression,
  keys: ExpressionSelection['keys'],
  seen: Map<Expression, Set<string>>,
): boolean {
  const path = JSON.stringify(keys);
  const prior = seen.get(value) ?? new Set<string>();
  if (prior.has(path)) return false;
  prior.add(path);
  seen.set(value, prior);
  return true;
}

function receiverInputs(
  owner: ObjectLiteralExpression,
  keys: ExpressionSelection['keys'],
): readonly ReceiverInput[] {
  const binding = objectBinding(owner) ?? owner;
  const fields = receiverSources(binding, keys).flatMap((value) =>
    isExpression(value) ? [{ owner: enclosingReceiver(value), value, keys: [] }] : [],
  );
  return [...fields, ...objectGetterInputs(owner, keys)];
}

/** A field expression reads the receiver of the surrounding function; an arrow retains that receiver. */
function enclosingReceiver(value: Expression): ObjectLiteralExpression | undefined {
  for (let at: Node = value; !isSourceFile(at); at = at.parent) {
    const { parent } = at;
    if (isClassDeclaration(parent) || isClassExpression(parent)) return undefined;
    if (!isFunctionLikeDeclaration(parent) || isArrowFunction(parent)) continue;
    if ('name' in parent && Object.is(parent.name, at)) continue;
    return propertyReceiver(parent);
  }
  return undefined;
}

/** A concise method belongs to its literal, as does a function supplied as a property value. */
function propertyReceiver(callable: Node): ObjectLiteralExpression | undefined {
  let holder = callable.parent;
  if (isFunctionExpression(callable)) {
    const { at, parent } = useOf(callable);
    if (!isPropertyAssignment(parent) || !Object.is(at, parent.initializer)) return undefined;
    holder = parent.parent;
  }
  return isObjectLiteralExpression(holder) ? holder : undefined;
}

/** Written object wrappers retain the same outer binding and its possible member writes. */
export function objectBinding(owner: ObjectLiteralExpression): Identifier | undefined {
  const { parent } = useOf(owner);
  return isVariableDeclaration(parent) && isIdentifier(parent.name) ? parent.name : undefined;
}

/** Selected getters on the object or a source-written spread may supply its field. */
function objectGetterInputs(
  owner: ObjectLiteralExpression,
  keys: ExpressionSelection['keys'],
): readonly ReceiverInput[] {
  const found: ReceiverInput[] = [];
  const pending: Expression[] = [owner];
  const seen = new Set<Expression>();
  while (pending.length > 0) {
    const next = pending.pop();
    if (next === undefined) continue;
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    seen.add(value);
    found.push(...objectGetterStep(value, keys, pending));
  }
  return found;
}

/** A getter source is either a written alias or an object with written spreads. */
function objectGetterStep(
  value: Expression,
  keys: ExpressionSelection['keys'],
  pending: Expression[],
): readonly ReceiverInput[] {
  if (isIdentifier(value)) {
    const declared = frameDeclarationOf(value);
    if (
      declared !== undefined &&
      isVariableDeclaration(declared) &&
      declared.initializer !== undefined
    )
      pending.push(declared.initializer);
    for (const assigned of framedAssignedSources(value)) {
      const sources =
        assigned.keys.length === 0
          ? [assigned.value]
          : receiverSources(assigned.value, assigned.keys).filter((each) => isExpression(each));
      pending.push(...sources);
    }
    return [];
  }
  if (!isObjectLiteralExpression(value)) return [];
  return value.properties.flatMap((property) => {
    if (isSpreadAssignment(property)) pending.push(property.expression);
    return isGetAccessorDeclaration(property) ? getterInputs(property, value, keys) : [];
  });
}

/** A selected getter answer remains at the original selected member path. */
function getterInputs(
  property: GetAccessorDeclaration,
  owner: ObjectLiteralExpression,
  keys: ExpressionSelection['keys'],
): readonly ReceiverInput[] {
  const [name, ...rest] = keys;
  const key = memberName(property.name);
  if (name !== undefined && key !== undefined && name !== key) return [];
  return answersOf(property).flatMap<ReceiverInput>((value) => {
    if (rest.length === 0 || membersOff(value, []).of.kind === SyntaxKind.ThisKeyword)
      return [{ owner, value, keys: rest }];
    return receiverSources(value, rest).flatMap((each) =>
      isExpression(each) ? [{ owner: enclosingReceiver(each), value: each, keys: [] }] : [],
    );
  });
}
