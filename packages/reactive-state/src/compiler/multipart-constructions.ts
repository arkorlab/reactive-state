import {
  type CallExpression,
  type ConstructorDeclaration,
  type Expression,
  isCallExpression,
  isClassStaticBlockDeclaration,
  isComputedPropertyName,
  isConstructorDeclaration,
  isExpressionStatement,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isNewExpression,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  isSpreadElement,
  isTypeNode,
  type NewExpression,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { boundCallOf, type BoundCall } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { readsCodeGlobal } from './code-globals.ts';
import { framedSubclassChain } from './framed-constructors.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietInputs } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { boundMultipartResult } from './multipart-bound-result.ts';
import { quietFormDataRead } from './multipart-constructor-history.ts';
import { formDataConstructor } from './multipart-formdata.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { quietWriterClasses } from './native-writer-subclass-history.ts';
import { nativePairArguments } from './write-prototype-arguments.ts';

/**
 * What the source shows of how a `Request` or a `Response` is constructed: directly, through
 * `Reflect.construct`, through a bound constructor, or by a transparent subclass that hands its
 * body and options to `super`. What the construction is given is read by the one that asks.
 */

/** What reads the body and the options a construction is given, at the construction. */
export interface MultipartReaders {
  /** The bodies a `Request`'s options show, by its arguments. */
  readonly bodies: (
    args: readonly Expression[],
    path: string | undefined,
    point: Node,
  ) => readonly Expression[];
  /** What constructing a `Request` or a `Response` of these arguments draws at random. */
  readonly read: (
    args: readonly Expression[],
    path: string | undefined,
    point: Node,
  ) => string | undefined;
}

const CONSTRUCTS: ReadonlySet<string> = new Set(['Reflect.construct']);
const FORM_DATA: ReadonlySet<string> = new Set(['FormData']);
const REQUESTS: ReadonlySet<string> = new Set(['Request']);
const RESPONSES: ReadonlySet<string> = new Set(['Response']);

/** The multipart boundary a construction draws at random, by its arguments as the source shows them. */
export function constructedMultipart(
  node: CallExpression | NewExpression,
  path: string | undefined,
  readers: MultipartReaders,
): string | undefined {
  if (isCallExpression(node)) return reflectedMultipart(node, readers);
  const given = node.arguments ?? [];
  const explicit =
    explicitSerializerMultipart(node, RESPONSES, 'Response', readers) ??
    explicitSerializerMultipart(node, REQUESTS, 'Request', readers);
  if (explicit !== undefined) return explicit;
  const bound = boundMultipart(node, node.expression, given, readers);
  if (bound !== undefined) return bound;
  const target = path ?? multipartTarget(node.expression);
  const direct = readers.read(given, target, node);
  if (direct !== undefined) return direct;
  const prefix = framedArgumentPrefix(node, given, target === 'Request' ? 2 : 1);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return undefined;
  return readers.read(prefix.values, target, node);
}

/** Original fixed native constructor frames retain their target and source-written argument list. */
function reflectedMultipart(call: CallExpression, readers: MultipartReaders): string | undefined {
  const given = nativePairArguments(call, CONSTRUCTS);
  const target = given?.[0];
  const list = given?.[1];
  if (target === undefined || list === undefined) return undefined;
  const args = framedAppliedArguments(call, list);
  if (args === undefined) return undefined;
  const bound = boundMultipart(call, target, args, readers);
  if (bound !== undefined) return bound;
  const path = multipartTarget(target);
  if (path === undefined) return undefined;
  const prefix = framedArgumentPrefix(call, args, path === 'Request' ? 2 : 1);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return undefined;
  return readers.read(prefix.values, path, call);
}

/** Known native bindings retain possible earlier captured constructor arguments. */
function boundMultipart(
  node: CallExpression | NewExpression,
  expression: Expression,
  given: readonly Expression[],
  readers: MultipartReaders,
): string | undefined {
  const bindings: BoundCall[] = [];
  const seen = new Set<Expression>();
  let target = expression;
  while (!seen.has(target)) {
    seen.add(target);
    const source = nativeCallableSource(target).source;
    if (!isCallExpression(source)) break;
    const bound = boundCallOf({ expression: source });
    if (bound === undefined) break;
    bindings.push(bound);
    target = bound.source;
  }
  if (bindings.length === 0) return undefined;
  const path = multipartTarget(target);
  const original = bindings.at(-1);
  if (path === undefined || original === undefined) return undefined;
  const names = path === 'Request' ? REQUESTS : RESPONSES;
  if (!framedNativeConstructor(target, names)) return undefined;
  if (!unchangedNativeBind(target, original.binding, names)) return undefined;
  const count = path === 'Request' ? 2 : 1;
  const argumentsOf: Expression[] = [];
  for (const { binding } of bindings.toReversed()) {
    const prefix = framedArgumentPrefix(binding, binding.arguments, count + 1);
    if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return undefined;
    argumentsOf.push(...prefix.values.slice(1));
  }
  const prefix = framedArgumentPrefix(node, given, Math.max(0, count - argumentsOf.length));
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return undefined;
  return boundMultipartResult(
    readers.read([...argumentsOf, ...prefix.values], path, node),
    bindings.length,
  );
}

/** Existing native identity keeps priority before a local serializer's default-constructor chain. */
function multipartTarget(target: Expression): string | undefined {
  if (framedNativeConstructor(target, REQUESTS)) return 'Request';
  if (framedNativeConstructor(target, RESPONSES)) return 'Response';
  if (defaultSerializer(target, REQUESTS)) return 'Request';
  return defaultSerializer(target, RESPONSES) ? 'Response' : undefined;
}

/** Only default derived constructors retain the original native body and options argument slots. */
function defaultSerializer(target: Expression, names: ReadonlySet<string>): boolean {
  const chain = framedSubclassChain(target, names);
  return (
    chain?.classes.every((declared) =>
      declared.members.every((member) => !isConstructorDeclaration(member)),
    ) === true
  );
}

/** An instantiated transparent subclass can serialize a directly written FormData at super. */
function explicitSerializerMultipart(
  node: NewExpression,
  names: ReadonlySet<string>,
  targetName: 'Request' | 'Response',
  readers: MultipartReaders,
): string | undefined {
  const target = node.expression;
  const chain = framedSubclassChain(target, names);
  // Of a native constructor itself, no class declares a constructor to read: the checks below, which
  // walk the file, decide nothing.
  if (chain === undefined || chain.classes.length === 0) return undefined;
  const argumentsOf = node.arguments ?? [];
  if (
    argumentsOf.some((argument) => isSpreadElement(argument)) ||
    !framedQuietInputs(argumentsOf, new Set()) ||
    exposedGlobalHolder(node)
  )
    return undefined;
  if (
    !quietWriterClasses(target, chain) ||
    chain.classes.some((declared) => !quietSerializerClass(declared))
  )
    return undefined;
  let given: readonly Expression[] = argumentsOf;
  let point: Node = node;
  for (const declared of chain.classes) {
    const constructor = declared.members.find(isConstructorDeclaration);
    if (constructor === undefined) continue;
    const applied = superArguments(constructor, given);
    if (applied === undefined) return undefined;
    given = applied.given;
    point = applied.call;
  }
  return superMultipart({ given, point }, node, targetName, readers);
}

/** Global holder escapes may replace a native constructor before the superclass call. */
function exposedGlobalHolder(node: Node): boolean {
  const pending: Node[] = [node.getSourceFile()];
  for (let value = pending.pop(); value !== undefined; value = pending.pop()) {
    if (isTypeNode(value)) continue;
    if (
      isIdentifier(value) &&
      ['global', 'globalThis', 'self', 'window'].includes(value.text) &&
      readsCodeGlobal(value)
    )
      return true;
    value.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

/** Evaluate the visible super arguments in the constructor that declares their formals. */
function superArguments(
  constructor: ConstructorDeclaration,
  given: readonly Expression[],
): { call: CallExpression; given: readonly Expression[] } | undefined {
  const first = constructor.body?.statements[0];
  if (first === undefined || !isExpressionStatement(first)) return undefined;
  const call = unwrapped(first.expression);
  if (!isCallExpression(call) || call.expression.kind !== SyntaxKind.SuperKeyword) return undefined;
  const actuals: Expression[] = [];
  for (const argument of call.arguments) {
    const value = unwrapped(argument);
    const index = constructor.parameters.findIndex(
      ({ name }) => isIdentifier(name) && isIdentifier(value) && name.text === value.text,
    );
    const actual = index === -1 ? argument : given[index];
    if (actual === undefined) return undefined;
    actuals.push(actual);
  }
  return { call, given: actuals };
}

/** Check the body that ultimately reaches the native constructor after each derived call. */
function superMultipart(
  { given, point }: { given: readonly Expression[]; point: Node },
  construction: NewExpression,
  targetName: 'Request' | 'Response',
  readers: MultipartReaders,
): string | undefined {
  const bodies =
    targetName === 'Request' ? readers.bodies(given, targetName, point) : given.slice(0, 1);
  const body = bodies
    .map((candidate) => unwrapped(candidate))
    .find((candidate) => isNewExpression(candidate) && formDataConstructor(candidate.expression));
  if (body === undefined || !isNewExpression(body)) return undefined;
  if (!unchangedNativeBind(body.expression, construction, FORM_DATA, quietFormDataRead))
    return 'may use an altered FormData constructor';
  return readers.read(given, targetName, point);
}

/** Class creation and instance fields may not alter the native superclass or serializer. */
function quietSerializerClass(
  declared: NonNullable<ReturnType<typeof framedSubclassChain>>['classes'][number],
): boolean {
  return declared.members.every((member) => {
    if (isClassStaticBlockDeclaration(member)) return false;
    if (isConstructorDeclaration(member) && !quietSerializerSuper(member)) return false;
    if (
      (isPropertyDeclaration(member) ||
        isMethodDeclaration(member) ||
        isGetAccessorDeclaration(member) ||
        isSetAccessorDeclaration(member)) &&
      isComputedPropertyName(member.name)
    )
      return false;
    return (
      !isPropertyDeclaration(member) ||
      member.initializer === undefined ||
      framedQuietInputs([member.initializer], new Set())
    );
  });
}

/** Every super input is evaluated before the inherited serializer is constructed. */
function quietSerializerSuper(constructor: ConstructorDeclaration): boolean {
  if (
    constructor.parameters.some((parameter) => {
      return (
        !isIdentifier(parameter.name) ||
        parameter.initializer !== undefined ||
        parameter.dotDotDotToken !== undefined
      );
    })
  )
    return false;
  const statements = constructor.body?.statements;
  const first = statements?.[0];
  if (first === undefined || statements?.length !== 1 || !isExpressionStatement(first))
    return false;
  const call = unwrapped(first.expression);
  return (
    isCallExpression(call) &&
    call.expression.kind === SyntaxKind.SuperKeyword &&
    call.arguments.every((argument) => !isSpreadElement(argument)) &&
    call.arguments.every((argument) => {
      return (
        framedQuietInputs([argument], FORM_DATA) ||
        constructor.parameters.some(
          ({ name }) => isIdentifier(name) && isIdentifier(argument) && name.text === argument.text,
        )
      );
    })
  );
}
