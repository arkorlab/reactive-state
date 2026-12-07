import {
  type CallExpression,
  type ConstructorDeclaration,
  isConstructorDeclaration,
  isBinaryExpression,
  isExpressionStatement,
  isReturnStatement,
  type Expression,
  isArrayLiteralExpression,
  isCallExpression,
  isClassStaticBlockDeclaration,
  isGetAccessorDeclaration,
  isMethodDeclaration,
  isPrivateIdentifier,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  isVariableStatement,
  type Identifier,
  type Node,
  type PropertyDeclaration,
  type Statement,
  SyntaxKind,
  isExpression,
  isIdentifier,
  isElementAccessExpression,
  isNewExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { answersLater } from './answers.ts';
import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { typeOnlyField } from './class-member-entries.ts';
import { frameMemberName } from './framed-bindings.ts';
import {
  framedPossibleSubclassChain,
  framedSubclassChain,
  type SubclassChain,
} from './framed-constructors.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietInputs, framedQuietSource } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { answersOf } from './kept-code.ts';
import { nativeMemberValue } from './native-body-consumers.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { installedBodyMember, runtimeMember } from './native-reader-members.ts';
import {
  quietWriterClasses,
  quietWriterOwner,
  writerMemberReplaced,
} from './native-writer-subclass-history.ts';
import { receiverSources } from './receiver-sources.ts';
import { memberName } from './write-member-names.ts';
import { nativePairArguments, nativePrefixArguments } from './write-prototype-arguments.ts';

/** Native writer sources whose queued write or close changes the desired size between requests. */

const WRITER_CHANGES: ReadonlySet<string> = new Set(['close', 'write']);
const WRITER_FACTORIES: ReadonlySet<string> = new Set(['WritableStream.prototype.getWriter']);
const REFLECT_APPLY: ReadonlySet<string> = new Set(['Reflect.apply']);
const REFLECT_CONSTRUCT: ReadonlySet<string> = new Set(['Reflect.construct']);
const WRITABLE_STREAM: ReadonlySet<string> = new Set(['WritableStream']);
const REFLECTS: ReadonlySet<string> = new Set(['Reflect']);
const NO_NATIVE_CALLS: ReadonlySet<string> = new Set();
const WRITABLE_OWNERS: ReadonlySet<string> = new Set([
  'CompressionStream',
  'DecompressionStream',
  'TextDecoderStream',
  'TextEncoderStream',
  'TransformStream',
]);

/** Whether the selected native writer construction supplies a written or closed receiver. */
export function nativeWriterConstruction(source: Expression, method: string): boolean {
  return (
    WRITER_CHANGES.has(method) &&
    nativeCallableSource(source).path?.join('.') === 'WritableStreamDefaultWriter'
  );
}

/** Whether a source-known native writable stream supplies the writer written or closed later. */
export function nativeWriterFactory(callee: Expression, method: string): boolean {
  if (!WRITER_CHANGES.has(method)) return false;
  const source = nativeCallableSource(callee).source;
  if (
    (!isPropertyAccessExpression(source) && !isElementAccessExpression(source)) ||
    frameMemberName(source) !== 'getWriter'
  )
    return false;
  return nativeWritable(source.expression);
}

/** Fixed native factory invocations supply writers through original call, apply and bound frames. */
export function nativeWriterInvocation(source: Expression, method: string): boolean {
  return (
    WRITER_CHANGES.has(method) &&
    isCallExpression(source) &&
    (nativePrefixArguments(source, WRITER_FACTORIES, 0) !== undefined ||
      aliasedWriterFactory(source))
  );
}

/** Intermediate constructor aliases preserve the native factory selected by an original wrapper. */
function aliasedWriterFactory(call: CallExpression): boolean {
  const target = wrappedWriterTarget(call);
  return (
    target !== undefined && WRITER_FACTORIES.has(nativeCallableSource(target).path?.join('.') ?? '')
  );
}

/** Member wrappers, fixed reflected targets and invoked bindings keep their original source nodes. */
function wrappedWriterTarget(call: CallExpression): Expression | undefined {
  const callee = unwrapped(call.expression);
  if (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) {
    const method = frameMemberName(callee);
    if (method === 'call' || method === 'apply') return callee.expression;
  }
  return nativePrefixArguments(call, REFLECT_APPLY, 1)?.[0] ?? boundCallOf(call)?.source;
}

/** A native writable construction or a native transform's selected writable supplies its writer. */
function nativeWritable(expression: Expression): boolean {
  for (const made of streamSources(expression)) {
    const constructor = streamConstructor(made);
    if (constructor !== undefined) {
      if (
        nativeWritableTarget(
          constructor,
          { created: made, at: expression, owner: expression },
          WRITABLE_STREAM,
          'getWriter',
        )
      )
        return true;
      continue;
    }
    if (
      (!isPropertyAccessExpression(made) && !isElementAccessExpression(made)) ||
      frameMemberName(made) !== 'writable'
    )
      continue;
    for (const owner of streamSources(made.expression)) {
      const target = streamConstructor(owner);
      if (
        target !== undefined &&
        nativeWritableTarget(
          target,
          { created: owner, at: expression, owner: made.expression },
          WRITABLE_OWNERS,
          'writable',
        )
      )
        return true;
    }
  }
  return false;
}

/** A default native stream subclass preserves the selected inherited writable member. */
function nativeWritableTarget(
  target: Expression,
  context: { readonly created: Expression; readonly at: Expression; readonly owner: Expression },
  names: ReadonlySet<string>,
  member: string,
): boolean {
  if (names.has(nativeCallableSource(target).path?.join('.') ?? '')) return true;
  if (boundWritableTarget(target, context, names)) return true;
  const chain = framedSubclassChain(target, names) ?? initializedWriterChain(target, names, member);
  // A constructor the compile cannot read as leaving the writer in place may have replaced it, so
  // the subclass keeps the tracking every possible subclass of a stream had: only a proof narrows.
  if (chain === undefined) return framedPossibleSubclassChain(target, names) !== undefined;
  return (
    ((quietWriterClasses(target, chain) && quietWriterOwner(context.owner, context.created)) ||
      !writerMemberReplaced(context.owner, member)) &&
    ordinaryChain(chain.classes, member)
  );
}

/** An instance field of the selected name shadows each member of that name the classes declare. */
function ordinaryChain(classes: SubclassChain['classes'], member: string): boolean {
  const field = installedBodyMember(classes, [], member);
  return classes.every((declared) => {
    return declared.members.every((value) => {
      const shadowed =
        field !== undefined &&
        field !== 'unknown' &&
        field !== value &&
        runtimeMember(value) &&
        memberName(value.name) === member;
      return shadowed || ordinaryMember(value, member);
    });
  });
}

/** A constructor may initialize ordinary fields while retaining the stream made by super; an overload signature has no body to read. */
function initializedWriterChain(
  target: Expression,
  names: ReadonlySet<string>,
  member: string,
): SubclassChain | undefined {
  const chain = framedPossibleSubclassChain(target, names);
  if (chain === undefined) return undefined;
  const initialized = chain.classes.every((declared) => {
    return declared.members.every((element) => {
      return (
        !isConstructorDeclaration(element) ||
        element.body === undefined ||
        initializesWriter(element, member)
      );
    });
  });
  return initialized ? chain : undefined;
}

/** Straight-line initialization leaves the selected inherited method or writable accessor in place. */
function initializesWriter(ctor: ConstructorDeclaration, member: string): boolean {
  const statements = ctor.body?.statements;
  const first = statements?.[0];
  if (
    first === undefined ||
    !isExpressionStatement(first) ||
    !isCallExpression(first.expression) ||
    first.expression.expression.kind !== SyntaxKind.SuperKeyword
  )
    return false;
  return statements?.slice(1).every((stmt) => keepsWriter(stmt, ctor, member)) === true;
}

/** A statement that returns the instance, declares a quiet local, or sets a field other than the member. */
function keepsWriter(stmt: Statement, ctor: ConstructorDeclaration, member: string): boolean {
  if (isReturnStatement(stmt))
    return (
      stmt.expression === undefined || unwrapped(stmt.expression).kind === SyntaxKind.ThisKeyword
    );
  if (isVariableStatement(stmt))
    return stmt.declarationList.declarations.every((declared) => {
      return (
        isIdentifier(declared.name) &&
        declared.initializer !== undefined &&
        quietConstructorValue(declared.initializer, ctor)
      );
    });
  if (!isExpressionStatement(stmt)) return false;
  const set = unwrapped(stmt.expression);
  if (!isBinaryExpression(set) || set.operatorToken.kind !== SyntaxKind.EqualsToken) return false;
  const field = unwrapped(set.left);
  if (!isPropertyAccessExpression(field) && !isElementAccessExpression(field)) return false;
  const name = frameMemberName(field);
  return (
    name !== undefined &&
    name !== member &&
    unwrapped(field.expression).kind === SyntaxKind.ThisKeyword &&
    quietConstructorValue(set.right, ctor)
  );
}

/** A parameter of the constructor, a value that never names the instance, or one that runs no native call. */
function quietConstructorValue(value: Expression, ctor: ConstructorDeclaration): boolean {
  const input = unwrapped(value);
  return (
    (isIdentifier(input) &&
      ctor.parameters.some(
        (param) => isIdentifier(param.name) && param.name.text === input.text,
      )) ||
    !namesReceiver(input) ||
    framedQuietInputs([input], NO_NATIVE_CALLS)
  );
}

/** Quiet native bind chains preserve the selected native stream constructor. */
function boundWritableTarget(
  target: Expression,
  context: { readonly created: Expression; readonly at: Expression; readonly owner: Expression },
  names: ReadonlySet<string>,
): boolean {
  if (!quietStreamCreation(context.created) || !quietWriterOwner(context.owner, context.created))
    return false;
  let current = target;
  const seen = new Set<Expression>();
  const bindings: { readonly source: Expression; readonly binding: CallExpression }[] = [];
  for (;;) {
    const source = framedQuietSource(current);
    if (source === undefined || !isCallExpression(source) || seen.has(source)) return false;
    seen.add(source);
    const bound = boundCallOf({ expression: source });
    if (bound === undefined || !framedQuietInputs(bound.binding.arguments, NO_NATIVE_CALLS))
      return false;
    bindings.push(bound);
    const native = nativeCallableSource(bound.source).path?.join('.');
    if (native !== undefined && names.has(native)) {
      const reads = new Set(bindings.map((item) => unwrapped(item.source)).filter(isIdentifier));
      const quietRead = (name: Identifier) => reads.has(name);
      return (
        bindings.every((item) =>
          unchangedNativeBind(item.source, item.binding, names, quietRead),
        ) &&
        unchangedNativeBind(
          bound.source,
          context.at,
          new Set([native, 'WritableStream']),
          quietRead,
        )
      );
    }
    current = bound.source;
  }
}

/** A default subclass preserves its native receiver only through quiet direct inputs. */
function quietStreamCreation(created: Expression): boolean {
  if (isNewExpression(created)) return framedQuietInputs(created.arguments ?? [], NO_NATIVE_CALLS);
  if (!isCallExpression(created) || created.arguments.length !== 2) return false;
  const list = created.arguments[1];
  return (
    list !== undefined &&
    isArrayLiteralExpression(unwrapped(list)) &&
    framedNativeConstructor(created.expression, REFLECT_CONSTRUCT) &&
    unchangedNativeBind(created.expression, created, REFLECTS) &&
    framedQuietInputs([list], NO_NATIVE_CALLS)
  );
}

/** An instance override or explicit constructor may replace native stream semantics. */
function ordinaryMember(value: Node, selected: string): boolean {
  if (isClassStaticBlockDeclaration(value)) return false;
  if (typeOnlyField(value)) return true;
  if (
    !isPropertyDeclaration(value) &&
    !isMethodDeclaration(value) &&
    !isGetAccessorDeclaration(value) &&
    !isSetAccessorDeclaration(value)
  )
    return true;
  if (
    selected === 'getWriter' &&
    memberName(value.name) === selected &&
    nativeMemberValue(value, isWriterFactory)
  )
    return true;
  if (delegatesToBase(value, selected)) return true;
  if (isPropertyDeclaration(value) && !quietInitializer(value)) return false;
  if (isPrivateIdentifier(value.name)) return true;
  const name = memberName(value.name);
  return (
    name !== undefined &&
    (value.modifiers?.some((modifier) => modifier.kind === SyntaxKind.StaticKeyword) === true ||
      name !== selected)
  );
}

/** A field's initializer runs with the stream as `this`: it is quiet when it is written so, or never names the stream. */
function quietInitializer(field: PropertyDeclaration): boolean {
  return (
    field.initializer === undefined ||
    !namesReceiver(field) ||
    framedQuietInputs([field.initializer], NO_NATIVE_CALLS)
  );
}

/** Whether `node` names `this` or `super` anywhere in it, through which the stream may be changed. */
function namesReceiver(node: Node): boolean {
  const pending = [node];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (next.kind === SyntaxKind.ThisKeyword || next.kind === SyntaxKind.SuperKeyword) return true;
    next.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

/** A synchronous method or getter that answers only what the base class's member of the name answers. */
function delegatesToBase(value: Node, selected: string): boolean {
  if (!isMethodDeclaration(value) && !isGetAccessorDeclaration(value)) return false;
  if (memberName(value.name) !== selected || answersLater(value)) return false;
  const answers = answersOf(value);
  return (
    answers.length > 0 &&
    answers.every((answer) => {
      const inner = unwrapped(answer);
      const read = isCallExpression(inner) ? unwrapped(inner.expression) : inner;
      return (
        (isPropertyAccessExpression(read) || isElementAccessExpression(read)) &&
        read.expression.kind === SyntaxKind.SuperKeyword &&
        frameMemberName(read) === selected
      );
    })
  );
}

/** Resolve a written alias to the native writer factory that owns its invocation receiver. */
function isWriterFactory(value: Expression): boolean {
  return WRITER_FACTORIES.has(nativeCallableSource(value).path?.join('.') ?? '');
}

/** A native construction keeps its original target through a fixed reflected frame. */
function streamConstructor(source: Expression): Expression | undefined {
  if (isNewExpression(source)) return source.expression;
  return isCallExpression(source) ? nativePairArguments(source, REFLECT_CONSTRUCT)?.[0] : undefined;
}

/** Original selected values keep lexical member sources while native constructions and calls stay opaque. */
function streamSources(expression: Expression): readonly Expression[] {
  const values: Expression[] = [];
  const pending = [expression];
  const seen = new Set<Expression>();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const value = nativeCallableSource(next).source;
    if (seen.has(value)) continue;
    seen.add(value);
    values.push(value);
    if (isNewExpression(value) || isCallExpression(value)) continue;
    const path = selectedStreamPath(value);
    for (const selected of receiverSources(path.root, path.keys)) {
      if (selected !== value && isExpression(selected)) pending.push(selected);
    }
  }
  return values;
}

/** Fixed members retain original keys, while an unresolved key keeps possible own receiver values. */
function selectedStreamPath(expression: Expression): {
  readonly root: Expression;
  readonly keys: readonly (string | undefined)[];
} {
  const keys: (string | undefined)[] = [];
  let root = unwrapped(expression);
  while (isPropertyAccessExpression(root) || isElementAccessExpression(root)) {
    keys.unshift(frameMemberName(root));
    root = unwrapped(root.expression);
  }
  return { root, keys };
}
