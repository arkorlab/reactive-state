import {
  type Expression,
  type Identifier,
  isCallExpression,
  isIdentifier,
  isMethodDeclaration,
  isNewExpression,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isSpreadAssignment,
  isVariableDeclaration,
  type Node,
  type ParameterDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { assignedTo } from './write-declarations.ts';
import type { Callees } from './write-handed-formals.ts';
import { loopAssigned } from './write-handed-patterns.ts';
import { memberName } from './write-member-names.ts';
import { membersGiven, prototypesGiven } from './write-members.ts';

/**
 * Which of the language's own objects a call's callee is a method of, where the code makes them
 * itself: a stream a construction makes, a reader or a writer it hands out, the controller the
 * language hands the functions of its underlying source, the text coders. A method named here is
 * the language's, as `Object.assign` is: what it writes is what `native-*-writes.ts` read, and it
 * runs no function of the application's. A class, a method or an object it does not name, and one
 * the code has given a member of its own or a prototype, keeps the callee unread.
 */

/** The language's classes this reads, by the name this calls their instances. */
type NativeClass =
  | 'ReadableStream'
  | 'ReadableStreamController'
  | 'ReadableStreamReader'
  | 'TextDecoder'
  | 'TextEncoder'
  | 'WritableStream'
  | 'WritableStreamWriter';

/** The methods of each, by name. */
const METHODS: ReadonlyMap<NativeClass, ReadonlySet<string>> = new Map<
  NativeClass,
  ReadonlySet<string>
>([
  ['ReadableStream', new Set(['cancel', 'getReader', 'pipeThrough', 'pipeTo', 'tee'])],
  ['ReadableStreamController', new Set(['close', 'enqueue', 'error'])],
  ['ReadableStreamReader', new Set(['cancel', 'read', 'releaseLock'])],
  ['TextDecoder', new Set(['decode'])],
  ['TextEncoder', new Set(['encode', 'encodeInto'])],
  ['WritableStream', new Set(['abort', 'close', 'getWriter'])],
  ['WritableStreamWriter', new Set(['abort', 'close', 'releaseLock', 'write'])],
]);

/** The global constructors whose instances are each class, which code may open (`nativeOpen`). */
const CONSTRUCTORS: ReadonlyMap<NativeClass, readonly string[]> = new Map<
  NativeClass,
  readonly string[]
>([
  ['ReadableStream', ['ReadableStream']],
  ['ReadableStreamController', ['ReadableStreamDefaultController', 'ReadableByteStreamController']],
  ['ReadableStreamReader', ['ReadableStreamDefaultReader', 'ReadableStreamBYOBReader']],
  ['TextDecoder', ['TextDecoder']],
  ['TextEncoder', ['TextEncoder']],
  ['WritableStream', ['WritableStream']],
  ['WritableStreamWriter', ['WritableStreamDefaultWriter']],
]);

/** What a class's instance hands out by a method: a stream's reader, a writable stream's writer. */
const ANSWERS: ReadonlyMap<string, readonly [NativeClass, NativeClass]> = new Map([
  ['getReader', ['ReadableStream', 'ReadableStreamReader']],
  ['getWriter', ['WritableStream', 'WritableStreamWriter']],
]);

/** The class a global constructor makes instances of, by its name. */
const MADE_BY: ReadonlyMap<string, NativeClass> = new Map([
  ['ReadableStream', 'ReadableStream'],
  ['ReadableStreamBYOBReader', 'ReadableStreamReader'],
  ['ReadableStreamDefaultReader', 'ReadableStreamReader'],
  ['TextDecoder', 'TextDecoder'],
  ['TextEncoder', 'TextEncoder'],
  ['WritableStream', 'WritableStream'],
  ['WritableStreamDefaultWriter', 'WritableStreamWriter'],
]);

/** The underlying-source methods of a `ReadableStream` the language hands its controller to, first. */
const SOURCE_METHODS: ReadonlySet<string> = new Set(['pull', 'start']);

/** How many names a value is read through. */
const STEPS = 16;

/**
 * Whether the member `key` of `value` is a method of the language's own object the code makes:
 * `source.pipeTo` of `const source = new ReadableStream(…)`, `controller.enqueue` of the
 * controller `start(controller)` is given, `reader.read` of `source.getReader()`.
 */
export function isNativeMethod(value: Expression, key: string, callees: Callees): boolean {
  const made = kindOf(value, key, callees, STEPS);
  if (made === undefined || METHODS.get(made)?.has(key) !== true) return false;
  return (CONSTRUCTORS.get(made) ?? []).every((name) => !callees.nativeOpen(name));
}

/** What one step of reading a value finds: its kind, or the expression it is read on as. */
type Found = { readonly kind: NativeClass } | { readonly next: Expression } | undefined;

/** The kind of the language's objects `value` is an instance of, where the code gave it no member `key` of its own. */
function kindOf(
  value: Expression,
  key: string,
  callees: Callees,
  steps: number,
): NativeClass | undefined {
  let at = unwrapped(value);
  for (let left = steps; left > 0; left -= 1) {
    const found = look(at, key, callees, left);
    if (found === undefined) return undefined;
    if ('kind' in found) return found.kind;
    at = found.next;
  }
  return undefined;
}

/** What `at` is: made by a construction, handed out by a stream, a controller, or a `const` name of one. */
function look(at: Expression, key: string, callees: Callees, left: number): Found {
  const made = isNewExpression(at)
    ? MADE_BY.get(callees.nativePathOf(at.expression) ?? '')
    : undefined;
  const answered = isCallExpression(at) ? answeredKind(at, callees, left - 1) : undefined;
  const kind = made ?? answered;
  if (kind !== undefined) return { kind };
  if (!isIdentifier(at)) return undefined;
  const declaration = frameDeclarationOf(at);
  if (declaration === undefined || !unpatched(at, key)) return undefined;
  if (isParameterDeclaration(declaration)) {
    const controller = isController(declaration, callees);
    return controller === undefined ? undefined : { kind: controller };
  }
  if (!isVariableDeclaration(declaration) || !isIdentifier(declaration.name)) return undefined;
  const { initializer } = declaration;
  if (initializer === undefined || loopAssigned(declaration)) return undefined;
  return assignedTo(declaration, at).length > 0 ? undefined : { next: unwrapped(initializer) };
}

/** The kind a method of a stream hands out: `source.getReader()`, `sink.getWriter()`. */
function answeredKind(call: Expression, callees: Callees, steps: number): NativeClass | undefined {
  if (!isCallExpression(call)) return undefined;
  const callee = unwrapped(call.expression);
  if (!isPropertyAccessExpression(callee)) return undefined;
  const name = frameMemberName(callee);
  const answer = name === undefined ? undefined : ANSWERS.get(name);
  if (name === undefined || answer === undefined) return undefined;
  const [from, to] = answer;
  return kindOf(callee.expression, name, callees, steps) === from ? to : undefined;
}

/**
 * Whether `formal` is the controller the language hands the `start` or `pull` of the underlying
 * source a `ReadableStream` is constructed with, a method of an object written there.
 */
function isController(formal: ParameterDeclaration, callees: Callees): NativeClass | undefined {
  const method: Node = formal.parent;
  if (!isMethodDeclaration(method) || method.parameters[0] !== formal) return undefined;
  const name = memberName(method.name);
  if (name === undefined || !SOURCE_METHODS.has(name)) return undefined;
  const source = method.parent;
  if (!isObjectLiteralExpression(source)) return undefined;
  const made = source.parent;
  if (!isNewExpression(made) || made.arguments?.[0] !== source) return undefined;
  if (callees.nativePathOf(made.expression) !== 'ReadableStream') return undefined;
  const own = source.properties.filter(
    (each) => !isSpreadAssignment(each) && memberName(each.name) === name,
  );
  return own.length === 1 ? 'ReadableStreamController' : undefined;
}

/** Whether no code gives `name` a member `key`, one by a key it cannot read, or a prototype. */
function unpatched(name: Identifier, key: string): boolean {
  if (prototypesGiven(name).length > 0) return false;
  return membersGiven(name).every(
    (given) =>
      given.path[0] !== undefined && given.path[0] !== key && given.path[0] !== '__proto__',
  );
}
