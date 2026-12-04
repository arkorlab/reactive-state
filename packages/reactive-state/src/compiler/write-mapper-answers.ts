import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isNewExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isSignatureDeclaration,
  isSpreadElement,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { thisOwner } from './class-instance-home.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { framedWrittenArray } from './framed-array-factories.ts';
import { arrayFromMapping } from './framed-array-from-mapper.ts';
import {
  arrayProjectedViews,
  arrayProjectionMayBeOverridden,
  mappedCall,
} from './framed-array-projections.ts';
import type { ArrayElementView } from './framed-array-rest.ts';
import { framedAtMethod } from './framed-at-methods.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedHeldValues } from './framed-held-members.ts';
import { framedAppliedArguments } from './framed-keys.ts';
import { mapperRestReadingViews } from './framed-mapper-rest.ts';
import { constantOrigin, framedNativeConstructor } from './framed-sources.ts';
import { framedAssignedValues } from './framed-writes.ts';
import { metadataParameters } from './input-bindings.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { arrayIndex } from './proxy-arrays.ts';
import { isTypedArray } from './retained.ts';
import type { Callees } from './write-handed-formals.ts';
import type { Source } from './write-origin-values.ts';

const ARRAY = new Set(['Array']);
const FRESH = { reached: 'none', sources: [] } as const;
const UNREAD = { reached: 'formal', sources: [] } as const;
type Mapping = NonNullable<ReturnType<typeof mappedCall>>;
interface Selected {
  readonly call: CallExpression;
  readonly key?: string | undefined;
  readonly member: boolean;
}

function selectedCall(node: Expression): Selected | undefined {
  if (isCallExpression(node)) return { call: node, member: false };
  if (!isPropertyAccessExpression(node) && !isElementAccessExpression(node)) return undefined;
  const key = frameMemberName(node);
  const call = key === 'length' ? constantOrigin(node.expression) : unwrapped(node.expression);
  return call !== undefined && isCallExpression(call) ? { call, member: true, key } : undefined;
}

/** A native mapper allocates an array that holds the values its callback can return. */
export function mapperAnswerSources(
  node: Expression,
  deep: boolean,
  callees: Callees,
): { readonly reached: 'formal' | 'none'; readonly sources: readonly Source[] } | undefined {
  const selected = selectedCall(node);
  if (selected === undefined) return undefined;
  const { call, key, member } = selected;
  const mapping = mappedCall(call) ?? arrayFromMapping(call);
  if (mapping === undefined) return undefined;
  if (!nativeMapping(call, mapping)) {
    const target = callees.functionsOf(call.expression, []);
    const known = !target.unread && target.functions.length > 0;
    return known ||
      (!deep && !member) ||
      isTypedArray(mapping.receiver, (value) => constantOrigin(value) ?? unwrapped(value))
      ? undefined
      : UNREAD;
  }
  if (key === 'length' || (!member && !deep)) return FRESH;
  const index = key === undefined ? undefined : arrayIndex(key);
  const views =
    arrayProjectedViews(call, index, (value) => framedWrittenArray(value, true) !== undefined, {
      heldValues: framedHeldValues,
    }) ?? receiverAnswers(mapping);
  if (
    views === undefined ||
    views.some((view) => view.unread === true || view.copied?.follow === false)
  )
    return UNREAD;
  const owners =
    mapping.callback === undefined ? [] : callees.functionsOf(mapping.callback, []).functions;
  const sources = views.flatMap((view) => viewSources(view, { call, mapping, deep, owners }));
  return { reached: 'none', sources };
}

function nativeMapping(call: CallExpression, mapping: Mapping): boolean {
  if (mapping.borrowed) return true;
  const receiver = unwrapped(mapping.receiver);
  const array =
    framedWrittenArray(receiver, true) !== undefined ||
    (isNewExpression(receiver) && framedNativeConstructor(receiver.expression, ARRAY));
  return array && !arrayProjectionMayBeOverridden(call);
}

interface OriginRead {
  readonly call: CallExpression;
  readonly mapping: Mapping;
  readonly deep: boolean;
  readonly owners: readonly Node[];
}

/** A mapper returning its own this needs the supplied receiver even when its other views are opaque. */
function receiverAnswers(mapping: Mapping): readonly ArrayElementView[] | undefined {
  const views: ArrayElementView[] = [];
  const other = framedAtMethod(mapping.callback, (value) => {
    if (unwrapped(value).kind !== SyntaxKind.ThisKeyword) return true;
    views.push({ value: unwrapped(value), element: true, index: undefined });
    return false;
  });
  return other === false ? views : undefined;
}

/** Callback-owned positions and receivers are actuals of the mapping, while captures keep their scope. */
function viewSources(view: ArrayElementView, read: OriginRead): readonly Source[] {
  if (view.packedRest !== undefined && (view.keys?.length ?? 0) > 0) {
    const argumentsOf = mapperRestReadingViews(view);
    if (argumentsOf !== undefined)
      return argumentsOf.flatMap((argument) => viewSources(argument, read));
  }
  const { value } = view;
  const { call, mapping, deep, owners } = read;
  if (value.kind === SyntaxKind.ThisKeyword && owners.some((fn) => fn === thisOwner(value))) {
    const receivers = mapperReceivers(call, mapping);
    if (receivers !== undefined)
      return receivers.map((node) => ({ node, deep: deep || mapping.method === 'flatMap' }));
  }
  const parameter = callbackParameter(value, read);
  if (parameter !== undefined) return parameter;
  const selected = (node: Expression) => selectedSources(node, view.keys ?? [], read);
  if (view.element === true) return selected(value);
  const array = framedWrittenArray(value, true);
  if (
    array !== undefined &&
    view.index !== undefined &&
    !array.elements.some((each) => isSpreadElement(each))
  ) {
    const entry = array.elements[view.index];
    return entry === undefined ? [] : selected(entry);
  }
  return [{ node: value, deep: true }];
}

/** Select the remaining member path before deciding whether a returned element is freshly allocated. */
function selectedSources(
  value: Expression,
  keys: readonly string[],
  read: OriginRead,
): readonly Source[] {
  if (keys.length === 0) return [{ node: value, deep: read.deep }];
  return framedSelectedValues(value, keys, read.call).map((choice) => {
    return {
      node: choice.value,
      deep: read.deep || choice.keys.length > 0 || Object.is(choice.value, value),
    };
  });
}

/** The native index is numeric. Only method mappers receive the source array in their third slot. */
function callbackParameter(
  value: Expression,
  { mapping, deep, owners }: OriginRead,
): readonly Source[] | undefined {
  if (!isIdentifier(value)) return undefined;
  const parameter = frameDeclarationOf(value);
  if (
    parameter === undefined ||
    !isParameterDeclaration(parameter) ||
    !isIdentifier(parameter.name) ||
    !isSignatureDeclaration(parameter.parent) ||
    !owners.includes(parameter.parent) ||
    framedAssignedValues(value).length > 0
  )
    return undefined;
  const parameters = metadataParameters(parameter.parent);
  if (parameter.dotDotDotToken !== undefined) {
    const position = parameters.indexOf(parameter);
    const holdsInput =
      position === 0 || (mapping.factory !== true && position >= 1 && position <= 2);
    return deep && holdsInput ? [{ node: mapping.receiver, deep: true }] : [];
  }
  if (parameters[1] === parameter) return [];
  if (parameters[2] !== parameter) return undefined;
  return mapping.factory === true ? [] : [{ node: mapping.receiver, deep }];
}

/** The supplied thisArg follows the native mapping's direct, borrowed or applied arguments. */
function mapperReceivers(
  call: CallExpression,
  mapping: Mapping,
): readonly Expression[] | undefined {
  if (mapping.factory === true) return nativeArgumentAt(call, call.arguments, 2);
  if (!mapping.borrowed) return nativeArgumentAt(call, call.arguments, 1);
  const borrowed = borrowedTextCall(call);
  if (borrowed === undefined) return undefined;
  const given =
    borrowed.applied === undefined
      ? borrowed.given
      : framedAppliedArguments(call, borrowed.applied);
  return given === undefined ? undefined : nativeArgumentAt(call, given, 1);
}
