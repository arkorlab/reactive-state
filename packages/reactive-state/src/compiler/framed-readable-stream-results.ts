import {
  type BinaryExpression,
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isAwaitExpression,
  isBinaryExpression,
  isBlock,
  isCallExpression,
  isElementAccessExpression,
  isExpression,
  isExpressionStatement,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  type NewExpression,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { useOf } from './code-globals.ts';
import { argumentArrayExposed } from './framed-array-selections.ts';
import { frameBindingOf, frameMemberName, type FrameBinding } from './framed-bindings.ts';
import { framedNativeErrorInput } from './framed-native-error-inputs.ts';
import { framedQuietData, framedQuietPrimitive } from './framed-native-evaluation.ts';
import { framedPrefixSameOwner, framedQuietOwnerPrefix } from './framed-native-prefix.ts';
import { framedOriginCoowned } from './framed-origin-ownership.ts';
import { framedReadableStart } from './framed-readable-start.ts';
import { framedNativeConstructor } from './framed-sources.ts';

/** An immediate native default read retains a closed start callback's first queued Error chunk. */

const NATIVE_PARSE = new Set(['JSON.parse']);
const STREAMS = new Set(['ReadableStream']);
const ERRORS = new Set([
  'AggregateError',
  'DOMException',
  'Error',
  'EvalError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TypeError',
  'URIError',
]);

/** Positive queued origins do not establish plain data or specialize arbitrary async stream flow. */
export function framedReadableStreamResult(
  node: Expression,
  selection: { readonly made: boolean; readonly keys: readonly string[] },
  error: (value: Expression, made: boolean, keys: readonly string[]) => boolean,
  writerOrigins = false,
): true | undefined {
  const selected = selectedRead(node, selection.keys, writerOrigins);
  if (selected === undefined) return undefined;
  if (writerOrigins && savedChunkReplaced(node, selected.keys)) return undefined;
  const source = streamSource(selected.stream);
  if (
    source === undefined ||
    !framedPrefixSameOwner(source.created, selected.call) ||
    argumentArrayExposed(selected.call, source.bindings, undefined, false)
  )
    return undefined;
  const start = framedReadableStart(source.created, writerOrigins);
  if (
    start === undefined ||
    !quietReadPrefix(selected.call, source.created, writerOrigins) ||
    !framedOriginCoowned(start.owned, selected.call) ||
    (!writerOrigins && !originalChunk(start.value, source.created))
  )
    return undefined;
  return error(start.value, selection.made, selected.keys) ? true : undefined;
}

/** A finished plain assignment can replace the queued slot before any observation of a saved read. */
function savedChunkReplaced(node: Expression, keys: readonly string[]): boolean {
  const read = unwrapped(node);
  if (!isAwaitExpression(read)) return false;
  const { at, parent } = useOf(read);
  if (!isVariableDeclaration(parent) || !isExpression(at) || parent.initializer !== at)
    return false;
  const write = assignmentAfter(parent);
  if (write === undefined) return false;
  const target = unwrapped(write.left);
  if (
    (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) ||
    frameMemberName(target) !== 'value'
  )
    return false;
  const receiver = unwrapped(target.expression);
  if (!isIdentifier(receiver) || frameBindingOf(receiver)?.binding !== parent) return false;
  const replacement = unwrapped(write.right);
  return (
    framedQuietPrimitive(replacement) ||
    (keys.length === 0 &&
      (isObjectLiteralExpression(replacement) || isArrayLiteralExpression(replacement)) &&
      framedQuietData(replacement))
  );
}

/** An immediate assignment after one whole const has no intervening result reads. */
function assignmentAfter(binding: VariableDeclaration): BinaryExpression | undefined {
  const list = binding.parent;
  if (
    !isIdentifier(binding.name) ||
    !isVariableDeclarationList(list) ||
    list.declarations.length !== 1 ||
    !/^const\b/u.test(list.getText(binding.getSourceFile()))
  )
    return undefined;
  const statement = list.parent;
  if (!isVariableStatement(statement) || !isBlock(statement.parent)) return undefined;
  const { statements } = statement.parent;
  const next = statements[statements.indexOf(statement) + 1];
  const value =
    next !== undefined && isExpressionStatement(next) ? unwrapped(next.expression) : undefined;
  return value !== undefined &&
    isBinaryExpression(value) &&
    value.operatorToken.kind === SyntaxKind.EqualsToken
    ? value
    : undefined;
}

/** Only the directly awaited first default read and its value slot retain a queued source. */
function selectedRead(
  node: Expression,
  keys: readonly string[],
  writerOrigins: boolean,
):
  | { readonly call: CallExpression; readonly stream: Expression; readonly keys: readonly string[] }
  | undefined {
  const path = [...keys];
  let value = unwrapped(node);
  while (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    const key = frameMemberName(value);
    if (key === undefined) return undefined;
    path.unshift(key);
    value = unwrapped(value.expression);
  }
  if (!isAwaitExpression(value) || path.shift() !== 'value') return undefined;
  if (!writerOrigins && !directValueAccess(value)) return undefined;
  const read = unwrapped(value.expression);
  if (!isCallExpression(read) || read.arguments.length > 0) return undefined;
  const reader = methodReceiver(read, 'read');
  const acquisition = reader === undefined ? undefined : unwrapped(reader);
  if (
    acquisition === undefined ||
    !isCallExpression(acquisition) ||
    acquisition.arguments.length > 0
  )
    return undefined;
  const stream = methodReceiver(acquisition, 'getReader');
  return stream === undefined ? undefined : { call: read, stream, keys: path };
}

/** Strict readers retain the prior directly selected value requirement. */
function directValueAccess(value: Expression): boolean {
  const used = useOf(value);
  return (
    (isPropertyAccessExpression(used.parent) || isElementAccessExpression(used.parent)) &&
    used.parent.expression === used.at &&
    frameMemberName(used.parent) === 'value'
  );
}

/** Known literal member names add no supplied key conversion before acquisition or read. */
function methodReceiver(call: CallExpression, name: string): Expression | undefined {
  const member = unwrapped(call.expression);
  return (isPropertyAccessExpression(member) || isElementAccessExpression(member)) &&
    frameMemberName(member) === name &&
    (!isElementAccessExpression(member) || framedQuietPrimitive(member.argumentExpression))
    ? member.expression
    : undefined;
}

/** Whole unchanged const stream aliases retain their original native construction node. */
function streamSource(
  expression: Expression,
): { readonly created: NewExpression; readonly bindings: ReadonlySet<FrameBinding> } | undefined {
  let value = unwrapped(expression);
  const bindings = new Set<FrameBinding>();
  while (isIdentifier(value)) {
    const source = frameBindingOf(value);
    if (source === undefined || source.keys.length > 0 || bindings.has(source.binding))
      return undefined;
    const { binding } = source;
    if (
      !isVariableDeclaration(binding) ||
      !isVariableDeclarationList(binding.parent) ||
      !/^const\b/u.test(binding.parent.getText(binding.getSourceFile())) ||
      binding.initializer === undefined
    )
      return undefined;
    bindings.add(binding);
    value = unwrapped(binding.initializer);
  }
  return isNewExpression(value) && framedNativeConstructor(value.expression, STREAMS)
    ? { created: value, bindings }
    : undefined;
}

/** Earlier source work stays opaque, while constructing this closed native start remains quiet. */
function quietReadPrefix(
  call: CallExpression,
  created: NewExpression,
  writerOrigins: boolean,
): boolean {
  return framedQuietOwnerPrefix(call, {
    primitive: framedQuietPrimitive,
    ...(writerOrigins && {
      deferredBinding: (declaration) => {
        const initializer =
          declaration.initializer === undefined ? undefined : unwrapped(declaration.initializer);
        return (
          initializer !== undefined &&
          isAwaitExpression(initializer) &&
          unwrapped(initializer.expression) === call
        );
      },
    }),
    value: (value) =>
      framedNativeConstructor(value, NATIVE_PARSE) || framedNativeConstructor(value, STREAMS),
    call: (node) => {
      return (
        framedNativeConstructor(node.expression, NATIVE_PARSE) &&
        node.arguments.length <= 1 &&
        node.arguments.every((argument) => framedQuietPrimitive(argument))
      );
    },
    construct: (node) => node === created && framedReadableStart(node, writerOrigins) !== undefined,
  });
}

/** The original Error input exposure proof remains separate from the selected queued member path. */
function originalChunk(source: Expression, created: NewExpression): boolean {
  if (framedNativeErrorInput(source, created, undefined, false)) return true;
  const value = unwrapped(source);
  return (
    (isNewExpression(value) || isCallExpression(value)) &&
    framedNativeConstructor(value.expression, ERRORS) &&
    (value.arguments ?? []).every((argument) => framedQuietData(argument))
  );
}
