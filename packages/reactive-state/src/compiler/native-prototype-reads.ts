import {
  type BindingElement,
  type ElementAccessExpression,
  type Expression,
  isArrayLiteralExpression,
  isBinaryExpression,
  isBindingElement,
  isElementAccessExpression,
  isExpression,
  isForInStatement,
  isForOfStatement,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isVariableDeclaration,
  type Node,
  type PropertyAccessExpression,
  type PropertyAssignment,
  type ShorthandPropertyAssignment,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { browserOnlyIn } from './browser-only.ts';
import { isErased, useOf } from './code-globals.ts';
import { functionSources } from './cross-functions.ts';
import { followed } from './cross-write-origins.ts';
import type { WriteReading } from './cross-write-types.ts';
import { lentThenSettlements } from './event-promise-executors.ts';
import { nullPrototype } from './exported-prototypes.ts';
import { constantKey, frameMemberName } from './framed-bindings.ts';
import { answersOf } from './kept-code.ts';
import {
  ARRAY_OWN,
  lentThens,
  lentValues,
  TARGET_HOLDERS,
  withinLending,
} from './native-prototype-lending.ts';
import { reflectedRead } from './render-intl-reflections.ts';
import { isScript } from './typescript.ts';
import { returnedContext } from './write-call-returns.ts';
import { rootedIn } from './write-import-origins.ts';
import { memberName } from './write-member-names.ts';
import { heldByValue } from './write-origins.ts';

/**
 * A read of a member: the name it reads — none, of a key the compile cannot read, which may be any
 * — and what it is read off, where the code shows it whole.
 */
interface Read {
  readonly name: string | undefined;
  readonly receiver?: Expression;
}

/**
 * The modules that hold what the module `file` may read of what its application lends through
 * native prototypes (`lentReads`): each value lent, as its own module resolves it.
 */
export function lentReadHolders(file: string, reading: WriteReading): readonly string[] {
  if (!isScript(file)) return [];
  const holders = new Set<string>();
  const values = lentReads(reading.parse(file));
  for (const value of values) {
    if (!isExpression(value)) continue;
    const from = value.getSourceFile().fileName;
    const found = withinLending(
      value,
      () => {
        return rootedIn(value, heldByValue(value, [], returnedContext())).flatMap((each) =>
          followed(each, from, { reading, seen: new Set() }).map((held) => held.holder),
        );
      },
      () => [from],
    );
    for (const holder of found) holders.add(holder);
  }
  return [...holders];
}

/**
 * What the application of `source` lends through native prototypes that its code may read: of a
 * name it reads off a value no literal there shows to hold it of its own — of every name, of a key
 * it cannot read — with what a function among them answers, which a call of it reads; and what a
 * lent `then` settles with, which a render asks of any object (`lentThens`). None of its code of
 * the browser alone (`browserOnlyIn`), which no server render runs.
 */
function lentReads(source: SourceFile): readonly Node[] {
  const found = new Set<Node>(lentThenSettlements(lentThens(source)));
  if (lentValues(source, undefined, undefined).length === 0) return [...found];
  const browserOnly = browserOnlyIn(source);
  const pending: Node[] = [source];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isErased(node) || browserOnly(node)) continue;
    for (const value of readValues(node)) {
      found.add(value);
      for (const fn of functionSources(value).functions) {
        for (const answer of answersOf(fn)) found.add(answer);
      }
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return [...found];
}

/** What the application lends that the read `node` may answer (`lentReads`); none of another. */
function readValues(node: Node): readonly Node[] {
  const read = readOf(node);
  if (read === undefined) return [];
  if (read.receiver !== undefined && ownedBy(unwrapped(read.receiver), read.name)) return [];
  return lentValues(node, undefined, read.name);
}

/**
 * What `node` reads of a member (`Read`): a member read but what an assignment or a loop only
 * writes, a field of an object pattern but its rest, or a native `Reflect.get`; none of another.
 */
function readOf(node: Node): Read | undefined {
  if (isPropertyAccessExpression(node) || isElementAccessExpression(node)) return memberRead(node);
  if (isBindingElement(node) && isObjectBindingPattern(node.parent)) return boundRead(node);
  if (isPropertyAssignment(node) || isShorthandPropertyAssignment(node)) return assignedRead(node);
  const reflected = reflectedRead(node);
  if (reflected === undefined) return undefined;
  const { key, target } = reflected;
  return { name: key === undefined ? undefined : constantKey(key), receiver: target };
}

/** What a field of an object binding pattern reads (`Read`); none of its rest. */
function boundRead(element: BindingElement): Read | undefined {
  if (element.dotDotDotToken !== undefined) return undefined;
  const keys: string[] = [];
  let declared: Node = element.parent.parent;
  while (isBindingElement(declared) && isObjectBindingPattern(declared.parent)) {
    const key = frameMemberName(declared);
    if (
      key === undefined ||
      declared.initializer !== undefined ||
      declared.dotDotDotToken !== undefined
    )
      return { name: frameMemberName(element) };
    keys.push(key);
    declared = declared.parent.parent;
  }
  let receiver = isVariableDeclaration(declared) ? declared.initializer : undefined;
  for (const key of keys.toReversed())
    receiver = receiver === undefined ? undefined : selectedObjectField(receiver, key);
  return { name: frameMemberName(element), ...(receiver !== undefined && { receiver }) };
}

function selectedObjectField(receiver: Expression, key: string): Expression | undefined {
  const value = unwrapped(receiver);
  if (!isObjectLiteralExpression(value)) return undefined;
  for (let index = value.properties.length - 1; index >= 0; index--) {
    const field = value.properties[index];
    if (field === undefined || isSpreadAssignment(field)) return undefined;
    const name = memberName(field.name);
    if (name === undefined) return undefined;
    if (name === key) return isPropertyAssignment(field) ? field.initializer : undefined;
  }
  return undefined;
}

/** What a field of an object an assignment or a loop takes apart reads (`Read`); none else. */
function assignedRead(field: PropertyAssignment | ShorthandPropertyAssignment): Read | undefined {
  const pattern = isObjectLiteralExpression(field.parent) ? patternOf(field.parent) : undefined;
  if (pattern === undefined) return undefined;
  const { source } = pattern;
  return { name: memberName(field.name), ...(source !== undefined && { receiver: source }) };
}

/** What a member read reads (`Read`); none of a private name, nor of what is only written. */
function memberRead(member: PropertyAccessExpression | ElementAccessExpression): Read | undefined {
  if (isPropertyAccessExpression(member) && isPrivateIdentifier(member.name)) return undefined;
  return patternOf(member) === undefined
    ? { name: frameMemberName(member), receiver: member.expression }
    : undefined;
}

/**
 * Whether `target` is what an assignment or a loop takes a value into — a pattern, or a part of one
 * — and what it takes, where `target` is the whole of what it takes it into: none else.
 */
function patternOf(target: Node): { readonly source?: Expression } | undefined {
  let { at, parent } = useOf(target);
  let whole = true;
  while (TARGET_HOLDERS.has(parent.kind)) {
    // What a field takes where the value holds none of it is read, not written.
    const initializer: Node | undefined = isShorthandPropertyAssignment(parent)
      ? parent.objectAssignmentInitializer
      : undefined;
    if (initializer === at) return undefined;
    whole = false;
    ({ at, parent } = useOf(parent));
  }
  if (isBinaryExpression(parent) && parent.left === at) {
    if (parent.operatorToken.kind !== SyntaxKind.EqualsToken) return undefined;
    return whole ? { source: parent.right } : {};
  }
  return (isForOfStatement(parent) || isForInStatement(parent)) && parent.initializer === at
    ? {}
    : undefined;
}

/**
 * Whether `receiver`, an object or an array written there, holds a member of `name` of its own:
 * an object of a prototype proven null, of every name.
 */
function ownedBy(receiver: Expression, name: string | undefined): boolean {
  if (isObjectLiteralExpression(receiver)) {
    if (nullPrototype(receiver)) return true;
    return (
      name !== undefined &&
      receiver.properties.some(
        (property) => !isSpreadAssignment(property) && memberName(property.name) === name,
      )
    );
  }
  return isArrayLiteralExpression(receiver) && name !== undefined && ARRAY_OWN.test(name);
}
