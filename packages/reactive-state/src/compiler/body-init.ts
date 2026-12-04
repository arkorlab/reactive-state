import {
  type BinaryExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isClassExpression,
  isConditionalExpression,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isTemplateExpression,
  isVariableDeclaration,
  isVoidExpression,
  SyntaxKind,
} from 'typescript/ast';

import { bodyFactory } from './body-makers.ts';
import { bodyOwner } from './body-owners.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { isPrototypeEntry } from './exported-prototypes.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { isConstantDeclaration } from './framed-source-changes.ts';
import { constantOrigin, framedSourceValues } from './framed-sources.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { quietWriterOwner } from './native-writer-subclass-history.ts';
import { isPrimitiveNonObjectLeaf } from './primitive-assign-sources.ts';
import { memberName } from './write-member-names.ts';

const FALLBACK_OPERATORS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionEqualsToken,
  SyntaxKind.QuestionQuestionToken,
]);

interface LiteralBody {
  readonly known: boolean;
  readonly value: Expression | undefined;
}

/** Only plain literal dictionaries show a definite body; opaque fields and copies prove none. */
export function literalBody(options: Expression | undefined): LiteralBody {
  if (options === undefined || nullish(options)) return { known: true, value: undefined };
  const value = unwrapped(options);
  if (!isObjectLiteralExpression(value)) return { known: false, value: undefined };
  let body: Expression | undefined;
  for (const member of value.properties) {
    let written: Expression;
    if (isPropertyAssignment(member)) written = member.initializer;
    else if (isShorthandPropertyAssignment(member) && isIdentifier(member.name))
      written = member.name;
    else return { known: false, value: undefined };
    const name = memberName(member.name);
    if (name === undefined || isPrototypeEntry(member)) return { known: false, value: undefined };
    if (name === 'body') body = written;
  }
  return { known: true, value: body };
}

/** The native nullish spellings, with a lexical undefined shadow left unproven. */
export function nullish(value: Expression): boolean {
  const at = unwrapped(value);
  return at.kind === SyntaxKind.NullKeyword || globalPathOf(at)?.join('.') === 'undefined';
}

/** A non-null replacement body prevents a new Request from taking its input Request's stream. */
export function replacementBody(source: Expression): boolean {
  const pending = [{ value: source, leaving: false }];
  const proven = new Set<Expression>();
  const active = new Set<Expression>();
  for (let step = pending.pop(); step !== undefined; step = pending.pop()) {
    const value = constantOrigin(step.value) ?? unwrapped(step.value);
    if (proven.has(value)) continue;
    if (step.leaving) {
      proven.add(value);
      active.delete(value);
      continue;
    }
    if (active.has(value)) return false;
    const inputs = replacementInputs(value);
    if (inputs === undefined) return false;
    active.add(value);
    pending.push(
      { value, leaving: true },
      ...inputs.map((input) => ({ value: input, leaving: false })),
    );
  }
  return true;
}

/** Every possible result must carry a body. An empty list already has a non-null value. */
function replacementInputs(value: Expression): readonly Expression[] | undefined {
  if (
    isNewExpression(value) ||
    isArrayLiteralExpression(value) ||
    isObjectLiteralExpression(value) ||
    isClassExpression(value) ||
    isTemplateExpression(value)
  )
    return [];
  if (isPrimitiveNonObjectLeaf(value))
    return isVoidExpression(value) || nullish(value) ? undefined : [];
  if (isConditionalExpression(value)) return framedSourceValues(value);
  if (isBinaryExpression(value)) return binaryBodyInputs(value);
  return streamInputs(value);
}

/** A short-circuited OR or nullish fallback returns a non-null left value when it skips the right. */
function binaryBodyInputs(value: BinaryExpression): readonly Expression[] | undefined {
  const kind = value.operatorToken.kind;
  if (
    kind === SyntaxKind.AmpersandAmpersandToken ||
    kind === SyntaxKind.AmpersandAmpersandEqualsToken
  )
    return [value.left, value.right];
  return FALLBACK_OPERATORS.has(kind) ? [value.right] : framedSourceValues(value);
}

function streamInputs(value: Expression): readonly Expression[] | undefined {
  const owner = isIdentifier(value) ? destructuredConstantBody(value) : bodyOwner(value);
  const made = owner === undefined ? undefined : constantOrigin(owner);
  if (owner === undefined || made === undefined || !quietWriterOwner(owner, made)) return undefined;
  if (
    isCallExpression(made) &&
    bodyFactory(made, (target) => nativeCallableSource(target).path?.join('.'))
  )
    return [];
  const body = constructedBody(made);
  return body === undefined ? undefined : [body];
}

function destructuredConstantBody(name: Identifier): Expression | undefined {
  const selected = frameBindingOf(name);
  if (
    selected?.keys.length !== 1 ||
    selected.keys[0] !== 'body' ||
    !isVariableDeclaration(selected.binding) ||
    !isConstantDeclaration(selected.binding)
  )
    return undefined;
  return selected.binding.initializer;
}

/** The source-written body of a native Response or the explicit body of a native Request. */
function constructedBody(made: Expression): Expression | undefined {
  if (!isNewExpression(made)) return undefined;
  const target = nativeCallableSource(made.expression).path?.join('.');
  const prefix = framedArgumentPrefix(made, made.arguments ?? []);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return undefined;
  if (target === 'Response') return prefix.values[0];
  if (target !== 'Request') return undefined;
  return literalBody(prefix.values[1]).value;
}
