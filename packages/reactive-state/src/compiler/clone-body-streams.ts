import {
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isConditionalExpression,
  isExpression,
  isExportAssignment,
  isElementAccessExpression,
  isPropertyAccessExpression,
  isIdentifier,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isStringLiteral,
  isVariableDeclaration,
  type NewExpression,
  type Node,
  type ObjectLiteralElementLike,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { bodyFactory } from './body-makers.ts';
import { bodyOwner } from './body-owners.ts';
import { unwrapped } from './bounded.ts';
import { browserOnlyIn } from './browser-only.ts';
import { globalPathOf, useOf } from './code-globals.ts';
import { keyOf } from './decode-reads.ts';
import { heldNative, type ProgramReading } from './decoder-streams.ts';
import { isPrototypeEntry } from './exported-prototypes.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedSourceValues } from './framed-sources.ts';
import { runsPerCall } from './kept-code.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { receiverSources } from './receiver-sources.ts';
import { isTypeOnly } from './scope.ts';
import { isScript } from './typescript.ts';
import { memberName } from './write-member-names.ts';

/**
 * Native cloning tees a body and locks its original stream, without setting `bodyUsed`: a write
 * observable through an original `.body` the module retained before a request cloned its owner.
 * Only source-written startup captures of that same native creation establish such a stream;
 * ordinary call answers and request-time temporary reads establish no new retained origin.
 */

type BodyCreation = CallExpression | NewExpression;

const CAPTURE_ASSIGNMENTS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);

const RETAINED = new WeakMap<SourceFile, ReadonlySet<BodyCreation>>();
const CAPTURES = new WeakMap<SourceFile, readonly Expression[]>();
const PROGRAM_RETAINED = new WeakMap<ProgramReading, ReadonlySet<BodyCreation>>();

/** Startup captures resolved through the existing imports of this whole-program reading alone. */
export function prepareClonedBodies(
  files: readonly string[],
  reading: ProgramReading,
  resolveOwner: (owner: Expression) => readonly Node[],
): void {
  const retained = new Set<BodyCreation>();
  for (const file of files) {
    if (!isScript(file)) continue;
    const owners = bodyCaptures(reading.parse(file));
    for (const owner of owners) {
      const creations = nativeCreations(resolveOwner(owner));
      for (const made of creations) retained.add(made);
    }
  }
  PROGRAM_RETAINED.set(reading, retained);
}

/** Whether the same native creation has an original stream retained locally or by this program. */
export function clonedBodyStream(source: Expression, reading?: ProgramReading): boolean {
  const made = creationOf(source);
  if (made === undefined || !mayHaveBody(made)) return false;
  return (
    retainedBodies(made.getSourceFile()).has(made) ||
    (reading !== undefined && PROGRAM_RETAINED.get(reading)?.has(made) === true)
  );
}

/** A selected construction or factory, or the callee the existing receiver observer reports. */
function creationOf(source: Expression): BodyCreation | undefined {
  const held = heldNative(source);
  if (held !== undefined) return held;
  const { at, parent } = useOf(source);
  return (isNewExpression(parent) || isCallExpression(parent)) && parent.expression === at
    ? parent
    : undefined;
}

/** Each same-origin native body whose stream a module-startup literal or binding retains. */
function retainedBodies(source: SourceFile): ReadonlySet<BodyCreation> {
  const cached = RETAINED.get(source);
  if (cached !== undefined) return cached;
  const retained = new Set(bodyCaptures(source).flatMap((owner) => capturedCreations(owner)));
  RETAINED.set(source, retained);
  return retained;
}

/** Body owners selected by source-written startup captures, independent of any import reading. */
function bodyCaptures(source: SourceFile): readonly Expression[] {
  const cached = CAPTURES.get(source);
  if (cached !== undefined) return cached;
  const captured: Expression[] = [];
  const skips = browserOnlyIn(source);
  const pending: Node[] = [...source.statements];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (skips(node) || isTypeOnly(node) || runsPerCall(node)) continue;
    const owner =
      assignedBodyOwner(node) ??
      (isExpression(node) && capturedValue(node) ? bodyOwner(node) : undefined);
    if (owner !== undefined) captured.push(owner);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  CAPTURES.set(source, captured);
  return captured;
}

/** A startup assignment pattern may retain the body without writing a member access. */
function assignedBodyOwner(node: Node): Expression | undefined {
  if (!isBinaryExpression(node) || node.operatorToken.kind !== SyntaxKind.EqualsToken)
    return undefined;
  const target = unwrapped(node.left);
  return isObjectLiteralExpression(target) && target.properties.some((member) => holdsBody(member))
    ? node.right
    : undefined;
}

/** A body assigned to a name or member is retained. A nested pattern only reads from it. */
function holdsBody(member: ObjectLiteralElementLike): boolean {
  if (isShorthandPropertyAssignment(member))
    return isIdentifier(member.name) && member.name.text === 'body';
  if (!isPropertyAssignment(member) || memberName(member.name) !== 'body') return false;
  let target = unwrapped(member.initializer);
  if (isBinaryExpression(target) && target.operatorToken.kind === SyntaxKind.EqualsToken)
    target = unwrapped(target.left);
  return (
    isIdentifier(target) || isPropertyAccessExpression(target) || isElementAccessExpression(target)
  );
}

/** Native creations selected by a capture's existing lexical and own-member receiver paths. */
function capturedCreations(owner: Expression): readonly BodyCreation[] {
  const keys: string[] = [];
  let root = unwrapped(owner);
  while (isPropertyAccessExpression(root) || isElementAccessExpression(root)) {
    const key = keyOf(root);
    if (key === undefined) return [];
    keys.unshift(key);
    root = unwrapped(root.expression);
  }
  return nativeCreations(receiverSources(root, keys));
}

/** Native creation nodes from existing positive source candidates, without inferring call answers. */
function nativeCreations(values: readonly Node[]): readonly BodyCreation[] {
  return values.flatMap((value): readonly BodyCreation[] => {
    const made = isExpression(value) ? heldNative(value) : undefined;
    return made === undefined ? [] : [made];
  });
}

/** A literal member or element is retained by its enclosing startup binding or assignment. */
function capturedValue(value: Expression): boolean {
  let current = value;
  for (;;) {
    const { at, parent } = useOf(current);
    if (!isExpression(at)) return false;
    if (isVariableDeclaration(parent)) return parent.initializer === at;
    if (isExportAssignment(parent)) return parent.expression === at;
    if (captureAssignment(at, parent)) return true;
    if (isBindingElement(parent))
      return (
        isIdentifier(at) &&
        parent.name === at &&
        isObjectBindingPattern(parent.parent) &&
        isVariableDeclaration(parent.parent.parent)
      );
    const outer = captureContainer(at, parent);
    if (outer === undefined) return false;
    current = outer;
  }
}

/** Plain and logical assignments can retain their supplied value at startup. */
function captureAssignment(value: Expression, parent: Node): boolean {
  return (
    isBinaryExpression(parent) &&
    parent.right === value &&
    CAPTURE_ASSIGNMENTS.has(parent.operatorToken.kind)
  );
}

/** An outer expression retains a selected result or a direct value written into a literal. */
function captureContainer(value: Expression, parent: Node): Expression | undefined {
  if (isBinaryExpression(parent) || isConditionalExpression(parent))
    return framedSourceValues(parent)?.includes(value) === true ? parent : undefined;
  if (isArrayLiteralExpression(parent)) return parent;
  return ((isPropertyAssignment(parent) && parent.initializer === value) ||
    (isShorthandPropertyAssignment(parent) && isIdentifier(value) && parent.name === value)) &&
    isObjectLiteralExpression(parent.parent)
    ? parent.parent
    : undefined;
}

/** Only the selected native body origin matters; known bodyless constructions have no stream. */
function mayHaveBody(made: BodyCreation): boolean {
  if (isCallExpression(made))
    return bodyFactory(made, (value) => nativeCallableSource(value).path?.join('.'));
  const native = nativeCallableSource(made.expression).path?.join('.');
  if (native !== 'Request' && native !== 'Response') return false;
  const prefix = framedArgumentPrefix(made, made.arguments ?? []);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return true;
  const [first, second] = prefix.values;
  if (native === 'Response') return first !== undefined && !nullish(first);
  if (first === undefined) return false;
  const input = unwrapped(first);
  return (!isStringLiteral(input) && !isNoSubstitutionTemplateLiteral(input)) || !emptyBody(second);
}

/** A plain literal RequestInit with absent or nullish own body proves no stream of a URL input. */
function emptyBody(options: Expression | undefined): boolean {
  if (options === undefined || nullish(options)) return true;
  const value = unwrapped(options);
  if (!isObjectLiteralExpression(value)) return false;
  let body: Expression | undefined;
  for (const member of value.properties) {
    let written: Expression;
    if (isPropertyAssignment(member)) written = member.initializer;
    else if (isShorthandPropertyAssignment(member) && isIdentifier(member.name))
      written = member.name;
    else return false;
    const name = memberName(member.name);
    if (name === undefined || isPrototypeEntry(member)) return false;
    if (name === 'body') body = written;
  }
  return body === undefined || nullish(body);
}

/** Written null and the unshadowed native undefined, without evaluating application helpers. */
function nullish(value: Expression): boolean {
  const at = unwrapped(value);
  return at.kind === SyntaxKind.NullKeyword || globalPathOf(at)?.join('.') === 'undefined';
}
