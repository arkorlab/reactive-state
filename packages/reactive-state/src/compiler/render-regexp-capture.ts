import {
  type BindingElement,
  type CallExpression,
  type Expression,
  type Identifier,
  type Node,
  type ObjectLiteralExpression,
  type PropertyAssignment,
  type ShorthandPropertyAssignment,
  isBinaryExpression,
  isAwaitExpression,
  isBindingElement,
  isCallExpression,
  isComputedPropertyName,
  isElementAccessExpression,
  isIdentifier,
  isNewExpression,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isRegularExpressionLiteral,
  isShorthandPropertyAssignment,
  isVariableDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { literalName, unwrapped } from './bounded.ts';
import { patternKey, useOf } from './code-globals.ts';
import { eventHelperAnswers } from './event-helper-returns.ts';
import { eventBindingSelections } from './event-parameter-selections.ts';
import { constantKey, frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeConstructor, framedSourceValues } from './framed-sources.ts';
import { initializerOf } from './framed.ts';
import { constantValue } from './numbers.ts';
import { regexpArraySource } from './render-regexp-array-source.ts';
import { regexpAwaitedSource } from './render-regexp-await-values.ts';
import { borrowedLookup } from './render-regexp-borrowed-lookup.ts';
import { regexpCallArguments } from './render-regexp-call-arguments.ts';
import { regexpCallbackBindingMatches } from './render-regexp-callback-inputs.ts';
import { regexpCompileReceiver } from './render-regexp-compile-receiver.ts';
import { regexpConstructionSource } from './render-regexp-construction-returns.ts';
import { regexpConstructorSources } from './render-regexp-constructor-sources.ts';
import { descriptorMapInputs } from './render-regexp-descriptor-map.ts';
import { regexpIdentifierMatches } from './render-regexp-identifier-sources.ts';
import { regexpMapSource } from './render-regexp-map-source.ts';
import { regexpProxySource } from './render-regexp-proxy-source.ts';
import {
  regexpMemberSelection,
  regexpSelectionSources,
  type RegexpSelection as CaptureSource,
} from './render-regexp-selections.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

type GlobalPath = (node: Node) => readonly string[] | undefined;
const CAPTURE_REASON = 'RegExp capture state';

type SourceKind = 'constructor' | 'instance' | 'descriptor' | `selection:${string}`;
type SourceVisits = Map<Expression, Set<SourceKind>>;
const SELECTION_LIMIT = { sources: 256 } as const;

/** Each original expression is classified once for each native source kind in one proof. */
function visitedSource(value: Expression, seen: SourceVisits, kind: SourceKind): boolean {
  const kinds = seen.get(value) ?? new Set<SourceKind>();
  if (kinds.has(kind)) return true;
  kinds.add(kind);
  seen.set(value, kinds);
  return false;
}

/** Legacy RegExp statics reflect the last match made anywhere in this isolate. */
const REGEXP_CAPTURE_INPUTS: ReadonlySet<string> = new Set([
  '$1',
  '$2',
  '$3',
  '$4',
  '$5',
  '$6',
  '$7',
  '$8',
  '$9',
  '$&',
  "$'",
  '$+',
  '$_',
  '$`',
  'input',
  'lastMatch',
  'lastParen',
  'leftContext',
  'rightContext',
]);

/** An unknown or captured constructor could later select a legacy capture property. */
export function regexpCaptureInput(node: Identifier): string | undefined {
  const { at, parent } = useOf(node);
  if ((isNewExpression(parent) || isCallExpression(parent)) && parent.expression === at)
    return undefined;
  if (
    isBinaryExpression(parent) &&
    parent.operatorToken.kind === SyntaxKind.InstanceOfKeyword &&
    parent.right === at
  )
    return undefined;
  if (
    (isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) &&
    parent.expression === at
  ) {
    const name = isPropertyAccessExpression(parent) ? parent.name.text : literalName(parent);
    return name === undefined || REGEXP_CAPTURE_INPUTS.has(name) ? CAPTURE_REASON : undefined;
  }
  return CAPTURE_REASON;
}

const REGEXP_CONSTRUCTORS: ReadonlySet<string> = new Set(['RegExp']);
const REFLECT_GET: ReadonlySet<string> = new Set(['Reflect.get']);
const REFLECT_CONSTRUCT: ReadonlySet<string> = new Set(['Reflect.construct']);
const CONSTRUCT_SLOTS = { consumed: 3, prototypeTarget: 2 } as const;
const CAPTURE_SELECTIONS: ReadonlySet<string> = new Set([
  'Object.getOwnPropertyDescriptor',
  'Reflect.get',
  'Reflect.getOwnPropertyDescriptor',
]);
const CONSTRUCTOR_DESCRIPTORS: ReadonlySet<string> = new Set([
  'Object.getOwnPropertyDescriptor',
  'Reflect.getOwnPropertyDescriptor',
]);
const CAPTURE_DESCRIPTOR_MAPS: ReadonlySet<string> = new Set(['Object.getOwnPropertyDescriptors']);
const INSTANCE_PROTOTYPES: ReadonlySet<string> = new Set([
  'Object.create',
  'Object.getPrototypeOf',
  'Reflect.getPrototypeOf',
]);

/** Static capture access through a source-known RegExp instance constructor reads isolate state. */
export function regexpConstructorCapture(node: Node, globalPath: GlobalPath): string | undefined {
  if (isCallExpression(node))
    return (
      reflectedCapture(node, globalPath) ??
      lookupCapture(node, globalPath) ??
      borrowedCapture(node, globalPath)
    );
  if (isBindingElement(node)) return bindingCapture(node, globalPath);
  const assigned = assignmentCapture(node, globalPath);
  if (assigned !== undefined) return assigned;
  if (!isPropertyAccessExpression(node) && !isElementAccessExpression(node)) return undefined;
  const key = isPropertyAccessExpression(node) ? node.name.text : literalName(node);
  if (key !== undefined && !REGEXP_CAPTURE_INPUTS.has(key)) return undefined;
  return regexpConstructorSource(node.expression, new Map(), globalPath)
    ? CAPTURE_REASON
    : undefined;
}

/** Assignment patterns read the selected native capture before writing their original target. */
function assignmentCapture(node: Node, globalPath: GlobalPath): string | undefined {
  if (!isPropertyAssignment(node) && !isShorthandPropertyAssignment(node)) return undefined;
  if (!isObjectLiteralExpression(node.parent)) return undefined;
  const key = assignmentKey(node);
  if (key !== undefined && !REGEXP_CAPTURE_INPUTS.has(key)) return undefined;
  const source = assignmentSource(node.parent);
  return source !== undefined && selectedConstructorSource(source, globalPath)
    ? CAPTURE_REASON
    : undefined;
}

/** Named binding reads use their original constructor source; rest copies exclude native statics. */
function bindingCapture(node: BindingElement, globalPath: GlobalPath): string | undefined {
  if (!isObjectBindingPattern(node.parent) || node.dotDotDotToken !== undefined) return undefined;
  const key = frameMemberName(node);
  if (key !== undefined && !REGEXP_CAPTURE_INPUTS.has(key)) return undefined;
  if (regexpCallbackBindingMatches(node, (source) => selectedConstructorSource(source, globalPath)))
    return CAPTURE_REASON;
  const source = bindingSource(node);
  if (source !== undefined && selectedConstructorSource(source, globalPath)) return CAPTURE_REASON;
  return eventBindingSelections(node).some((actual) =>
    selectedConstructorSource(actual, globalPath),
  )
    ? CAPTURE_REASON
    : undefined;
}

/** Literal and constant computed assignment keys keep their original lexical identity. */
function assignmentKey(node: PropertyAssignment | ShorthandPropertyAssignment): string | undefined {
  return isComputedPropertyName(node.name) ? constantKey(node.name.expression) : patternKey(node);
}

/** Enclosing object assignment selections lead to the same original right-hand expression. */
function assignmentSource(pattern: ObjectLiteralExpression): CaptureSource | undefined {
  let { at, parent } = useOf(pattern);
  const keys: (string | undefined)[] = [];
  for (;;) {
    if (isBinaryExpression(parent) && parent.operatorToken.kind === SyntaxKind.EqualsToken)
      return parent.left === at ? { value: parent.right, keys } : undefined;
    if (
      !isPropertyAssignment(parent) ||
      parent.initializer !== at ||
      !isObjectLiteralExpression(parent.parent)
    )
      return undefined;
    keys.unshift(assignmentKey(parent));
    ({ at, parent } = useOf(parent.parent));
  }
}

/** Enclosing object bindings retain every original selected key before the final capture read. */
function bindingSource(node: BindingElement): CaptureSource | undefined {
  let owner = node.parent.parent;
  const keys: (string | undefined)[] = [];
  while (isBindingElement(owner)) {
    if (!isObjectBindingPattern(owner.parent) || owner.dotDotDotToken !== undefined)
      return undefined;
    keys.unshift(frameMemberName(owner));
    owner = owner.parent.parent;
  }
  const value =
    isVariableDeclaration(owner) || isParameterDeclaration(owner) ? owner.initializer : undefined;
  return value === undefined ? undefined : { value, keys };
}

/** Finite source selections preserve native constructor identity through nested literal fields. */
function selectedConstructorSource(
  source: CaptureSource,
  globalPath: GlobalPath,
  seen: SourceVisits = new Map(),
  kind: 'constructor' | 'instance' = 'constructor',
): boolean {
  const pending: (CaptureSource & { readonly ancestors: ReadonlySet<Expression> })[] = [
    { ...source, ancestors: new Set() },
  ];
  let checked = 0;
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    checked += 1;
    if (checked > SELECTION_LIMIT.sources) return true;
    const value = unwrapped(next.value);
    if (visitedSource(value, seen, `selection:${kind}:${JSON.stringify(next.keys)}`)) continue;
    if (next.ancestors.has(value)) return true;
    if (matchesSelectedConstructor(value, next.keys, globalPath, { seen, kind })) return true;
    if (next.keys.length === 0) continue;
    const ancestors = new Set(next.ancestors).add(value);
    const selections = regexpSelectionSources(value, next.keys);
    if (selections === undefined) return true;
    pending.push(...selections.map((selected) => ({ ...selected, ancestors })));
  }
  return false;
}

/** The original selected value or one native instance constructor can supply the constructor. */
function matchesSelectedConstructor(
  value: Expression,
  keys: CaptureSource['keys'],
  globalPath: GlobalPath,
  context: { readonly seen: SourceVisits; readonly kind: 'constructor' | 'instance' },
): boolean {
  const { seen, kind } = context;
  if (keys.length === 0)
    return kind === 'constructor'
      ? regexpConstructorSource(value, seen, globalPath)
      : regexpInstanceSource(value, seen, globalPath);
  return kind === 'constructor' && selectsInstanceConstructor(value, keys, globalPath, seen);
}

/** A single enclosing constructor selection can read the native constructor off an instance. */
function selectsInstanceConstructor(
  value: Expression,
  keys: CaptureSource['keys'],
  globalPath: GlobalPath,
  seen: SourceVisits,
): boolean {
  return (
    keys.length === 1 &&
    (keys[0] === undefined || keys[0] === 'constructor') &&
    regexpInstanceSource(value, seen, globalPath)
  );
}

/** Native legacy getter lookup can expose an accessor reading isolate-wide capture state. */
function lookupCapture(node: CallExpression, globalPath: GlobalPath): string | undefined {
  const method = unwrapped(node.expression);
  if (
    (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) ||
    frameMemberName(method) !== '__lookupGetter__'
  )
    return undefined;
  const prefix = framedArgumentPrefix(node, node.arguments, 1);
  const selected = prefix.values[0];
  const uncertain = prefix.unknown || (prefix.alternatives?.length ?? 0) > 0;
  if (selected === undefined && !uncertain) return undefined;
  const key = uncertain || selected === undefined ? undefined : constantValue(selected);
  if (key !== undefined && !REGEXP_CAPTURE_INPUTS.has(String(key))) return undefined;
  return regexpConstructorSource(method.expression, new Map(), globalPath)
    ? CAPTURE_REASON
    : undefined;
}

/** Borrowed legacy getter lookup retains its original receiver and selected key. */
function borrowedCapture(node: CallExpression, globalPath: GlobalPath): string | undefined {
  const selected = borrowedLookup(node);
  if (selected === undefined || (selected.key === undefined && !selected.unknown)) return undefined;
  const key =
    selected.unknown || selected.key === undefined ? undefined : constantValue(selected.key);
  if (key !== undefined && !REGEXP_CAPTURE_INPUTS.has(String(key))) return undefined;
  return selected.receiver === undefined ||
    regexpConstructorSource(selected.receiver, new Map(), globalPath)
    ? CAPTURE_REASON
    : undefined;
}

/** Native reflection can expose a legacy capture value or its accessor. */
function reflectedCapture(node: Expression, globalPath: GlobalPath): string | undefined {
  if (!isCallExpression(node)) return undefined;
  const described = nativePrefixArguments(node, CAPTURE_DESCRIPTOR_MAPS, 1)?.[0];
  if (described !== undefined)
    return regexpConstructorSource(described, new Map(), globalPath) ? CAPTURE_REASON : undefined;
  const prefix = nativePrefixArguments(node, CAPTURE_SELECTIONS, 2);
  const target = prefix?.[0];
  const selected = prefix?.[1];
  if (target === undefined || selected === undefined) return undefined;
  const key = constantValue(selected);
  if (key !== undefined && !REGEXP_CAPTURE_INPUTS.has(String(key))) return undefined;
  return regexpConstructorSource(target, new Map(), globalPath) ? CAPTURE_REASON : undefined;
}

/** A constructor property of a native RegExp instance can name the native RegExp constructor. */
function regexpConstructorSource(
  expression: Expression,
  seen: SourceVisits,
  globalPath: GlobalPath,
): boolean {
  const value = unwrapped(expression);
  if (visitedSource(value, seen, 'constructor')) return false;
  if (isAwaitExpression(value))
    return regexpAwaitedSource(value.expression, (answer) =>
      regexpConstructorSource(answer, seen, globalPath),
    );
  const proxy = regexpProxySource(value);
  if (proxy === null) return true;
  if (proxy !== undefined)
    return proxy.some((target) => regexpConstructorSource(target, seen, globalPath));
  const sources = regexpConstructorSources(value);
  if (sources !== undefined)
    return (
      sources === null || sources.some((each) => regexpConstructorSource(each, seen, globalPath))
    );
  if (isIdentifier(value))
    return regexpIdentifierMatches(value, {
      whole: (actual) => regexpConstructorSource(actual, seen, globalPath),
      selected: (source) => selectedConstructorSource(source, globalPath, seen),
    });
  if (isCallExpression(value)) return calledConstructorSource(value, seen, globalPath);
  if (!isPropertyAccessExpression(value) && !isElementAccessExpression(value)) return false;
  const key = isPropertyAccessExpression(value) ? value.name.text : literalName(value);
  if (
    (key === undefined || key === 'value') &&
    descriptorConstructorSource(value.expression, seen, globalPath)
  )
    return true;
  if (
    (key === undefined || key === 'constructor') &&
    regexpInstanceSource(value.expression, seen, globalPath)
  )
    return true;
  const selected = regexpMemberSelection(value);
  return selected.keys.length > 0 && selectedConstructorSource(selected, globalPath, seen);
}

/** Native collection selections keep their original element and member path. */
function selectedArraySource(
  call: CallExpression,
  seen: SourceVisits,
  globalPath: GlobalPath,
  kind: 'constructor' | 'instance',
): boolean {
  const selected = (value: Expression, keys: readonly string[] = []) =>
    selectedConstructorSource({ value, keys }, globalPath, seen, kind);
  return regexpArraySource(call, selected) || regexpMapSource(call, selected) === true;
}

/** Synchronous source answers retain their lexical constructor origins beside native reflection. */
function calledConstructorSource(
  call: CallExpression,
  seen: SourceVisits,
  globalPath: GlobalPath,
): boolean {
  return (
    regexpConstructionSource(call, (answer) => regexpConstructorSource(answer, seen, globalPath)) ||
    selectedArraySource(call, seen, globalPath, 'constructor') ||
    reflectedConstructorSource(call, seen, globalPath) ||
    eventHelperAnswers(call).some((answer) => regexpConstructorSource(answer, seen, globalPath)) ||
    regexpCallArguments(call).some((answer) => regexpConstructorSource(answer, seen, globalPath))
  );
}

/** The native constructor descriptor retains its original RegExp prototype target. */
function descriptorConstructorSource(
  expression: Expression,
  seen: SourceVisits,
  globalPath: GlobalPath,
): boolean {
  const value = unwrapped(expression);
  if (visitedSource(value, seen, 'descriptor')) return false;
  if (isIdentifier(value)) {
    const initial = initializerOf(value);
    return initial !== undefined && descriptorConstructorSource(initial, seen, globalPath);
  }
  const mapped = descriptorMapInputs(value);
  if (
    mapped === undefined ||
    mapped.some((target) => regexpInstanceSource(target, seen, globalPath))
  )
    return true;
  if (!isCallExpression(value)) return false;
  const [target, name] = nativePrefixArguments(value, CONSTRUCTOR_DESCRIPTORS, 2) ?? [];
  if (target === undefined || name === undefined) return false;
  const key = constantValue(name);
  return (
    (key === undefined || key === 'constructor') && regexpInstanceSource(target, seen, globalPath)
  );
}

/** A native reflected constructor lookup can select the same RegExp constructor. */
function reflectedConstructorSource(
  value: CallExpression,
  seen: SourceVisits,
  globalPath: GlobalPath,
): boolean {
  const prefix = nativePrefixArguments(value, REFLECT_GET, 2);
  const target = prefix?.[0];
  const selected = prefix?.[1];
  if (target === undefined || selected === undefined) return false;
  const key = constantValue(selected);
  return (
    (key === undefined || key === 'constructor') && regexpInstanceSource(target, seen, globalPath)
  );
}

/** Source-written regex literals, native constructor calls and prototype name RegExp instances. */
function regexpInstanceSource(
  expression: Expression,
  seen: SourceVisits,
  globalPath: GlobalPath,
): boolean {
  const value = unwrapped(expression);
  if (visitedSource(value, seen, 'instance')) return false;
  if (isAwaitExpression(value))
    return regexpAwaitedSource(value.expression, (answer) =>
      regexpInstanceSource(answer, seen, globalPath),
    );
  const proxy = regexpProxySource(value);
  if (proxy === null) return true;
  if (proxy !== undefined)
    return proxy.some((target) => regexpInstanceSource(target, seen, globalPath));
  const sources = framedSourceValues(value);
  if (sources !== undefined)
    return sources.some((each) => regexpInstanceSource(each, seen, globalPath));
  if (isRegularExpressionLiteral(value)) return true;
  if (globalPath(value)?.join('.') === 'RegExp.prototype') return true;
  if (isCallExpression(value)) return calledInstanceSource(value, seen, globalPath);
  if (isNewExpression(value))
    return (
      framedNativeConstructor(value.expression, REGEXP_CONSTRUCTORS) ||
      regexpConstructorSource(value.expression, seen, globalPath) ||
      regexpConstructionSource(value, (answer) => regexpInstanceSource(answer, seen, globalPath))
    );
  if (!isIdentifier(value)) return selectedInstanceSource(value, seen, globalPath);
  return regexpIdentifierMatches(value, {
    whole: (actual) => regexpInstanceSource(actual, seen, globalPath),
    selected: (source) => selectedConstructorSource(source, globalPath, seen, 'instance'),
  });
}

/** Selected member values can retain a native instance through their original holder. */
function selectedInstanceSource(
  value: Expression,
  seen: SourceVisits,
  globalPath: GlobalPath,
): boolean {
  if (!isPropertyAccessExpression(value) && !isElementAccessExpression(value)) return false;
  const selection = regexpMemberSelection(value);
  return (
    selection.keys.length > 0 && selectedConstructorSource(selection, globalPath, seen, 'instance')
  );
}

/** Source calls retain native instances alongside original source-helper answers. */
function calledInstanceSource(
  value: CallExpression,
  seen: SourceVisits,
  globalPath: GlobalPath,
): boolean {
  const compiled = regexpCompileReceiver(value);
  if (
    compiled === null ||
    (compiled !== undefined && regexpInstanceSource(compiled, seen, globalPath))
  )
    return true;
  const original = nativePrefixArguments(value, INSTANCE_PROTOTYPES, 1)?.[0];
  if (original !== undefined && regexpInstanceSource(original, seen, globalPath)) return true;
  const reflected = nativePrefixArguments(value, REFLECT_CONSTRUCT, CONSTRUCT_SLOTS.consumed);
  const constructed = reflected?.[CONSTRUCT_SLOTS.prototypeTarget] ?? reflected?.[0];
  if (
    constructed !== undefined &&
    (framedNativeConstructor(constructed, REGEXP_CONSTRUCTORS) ||
      regexpConstructorSource(constructed, seen, globalPath))
  )
    return true;
  return (
    regexpConstructionSource(value, (answer) => regexpInstanceSource(answer, seen, globalPath)) ||
    selectedArraySource(value, seen, globalPath, 'instance') ||
    framedNativeConstructor(value.expression, REGEXP_CONSTRUCTORS) ||
    eventHelperAnswers(value).some((answer) => regexpInstanceSource(answer, seen, globalPath)) ||
    regexpCallArguments(value).some((answer) => regexpInstanceSource(answer, seen, globalPath))
  );
}
