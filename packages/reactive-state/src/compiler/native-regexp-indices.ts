import {
  type CallExpression,
  type Expression,
  type NewExpression,
  type Node,
  isAssignmentOperator,
  isBinaryExpression,
  isCallExpression,
  isDeleteExpression,
  isElementAccessExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isSpreadElement,
  isNewExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { browserOnlyIn } from './browser-only.ts';
import { followed } from './cross-write-origins.ts';
import type { WriteReading } from './cross-writes.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedQuietPrimitive } from './framed-native-evaluation.ts';
import { initializerOf } from './framed.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { exposedRegExpMethod, nativeRegExpTargets } from './native-regexp-invocations.ts';
import {
  nativeRegExpRetainedInput,
  nativeRegExpSource,
  nativeRegExpSources,
} from './native-regexp-sources.ts';
import { nativeTextPatternTargets } from './native-text-pattern-writes.ts';
import { constantValue } from './numbers.ts';
import {
  globalPatternResets,
  keepsPatternIndex,
  nativePatternSymbol,
  symbolPatternChanges,
} from './pattern-writes.ts';
import { returnedContext } from './write-call-returns.ts';
import { heldByValue } from './write-origins.ts';

interface Reading {
  readonly parse: WriteReading['parse'];
}
interface Prepared {
  readonly files: readonly string[];
  readonly reading: WriteReading;
}
type Effects = Map<Expression, boolean>;
const PENDING = new WeakMap<Reading, Prepared>();
const INDICES = new WeakMap<Reading, Effects | null>();
const OPAQUE_PROTOCOLS = new WeakMap<Reading, ReadonlySet<string> | null>();
const RECEIVER_DISPATCH = new WeakMap<Reading, Set<Expression>>();
const INDEXING = new Set(['exec', 'test']);
const READONLY = new Set(['Symbol.matchAll', 'Symbol.search', 'Symbol.split']);
const RESETTING = new Set(['Symbol.match', 'Symbol.replace']);
const DISPATCH = new Set([
  ...RESETTING,
  'constructor',
  'exec',
  'flags',
  'global',
  'source',
  'sticky',
  'Symbol.matchAll',
  'Symbol.search',
  'Symbol.split',
  'Symbol.toPrimitive',
  'toString',
  'unicode',
  'unicodeSets',
  'valueOf',
]);
const TEXT_NATIVES = new Set(['match', 'matchAll', 'replace', 'replaceAll', 'search', 'split']);

interface Observation {
  readonly file: string;
  readonly reading: WriteReading;
  readonly effects: Effects;
}

/**
 * Prepasses and primitive-box collection run before pattern-index effects are observed, whether or
 * not an earlier query has already built them: the collection never depends on query order.
 */
export function withoutRegExpIndices<T>(reading: Reading, run: () => T): T {
  const hadIndices = INDICES.has(reading);
  const previousIndices = INDICES.get(reading);
  const hadOpaque = OPAQUE_PROTOCOLS.has(reading);
  const previousOpaque = OPAQUE_PROTOCOLS.get(reading);
  INDICES.set(reading, null);
  OPAQUE_PROTOCOLS.set(reading, null);
  try {
    return run();
  } finally {
    if (hadIndices) INDICES.set(reading, previousIndices ?? null);
    else INDICES.delete(reading);
    if (hadOpaque) OPAQUE_PROTOCOLS.set(reading, previousOpaque ?? null);
    else OPAQUE_PROTOCOLS.delete(reading);
  }
}

/** Registers the application's files so pattern-index effects are scanned on first pattern query. */
export function prepareRegExpIndices(files: readonly string[], reading: WriteReading): void {
  INDICES.delete(reading);
  OPAQUE_PROTOCOLS.delete(reading);
  RECEIVER_DISPATCH.delete(reading);
  PENDING.set(reading, { files, reading });
}

/** Collects finite source-written index effects once when an imported pattern is inspected. */
function ensureRegExpIndices(reading: Reading): void {
  if (INDICES.has(reading)) return;
  const prepared = PENDING.get(reading);
  if (prepared === undefined) return;
  PENDING.delete(reading);
  INDICES.set(reading, null);
  OPAQUE_PROTOCOLS.set(reading, null);
  RECEIVER_DISPATCH.set(reading, new Set());
  const effects: Effects = new Map();
  const opaque = new Set<string>();
  const calls: { readonly call: CallExpression; readonly file: string }[] = [];
  for (const file of prepared.files) {
    const source = prepared.reading.parse(file);
    const skips = browserOnlyIn(source);
    const visit = (node: Node): void => {
      if (skips(node)) return;
      const method = exposedRegExpMethod(node, prepared.reading);
      if (method !== undefined) opaque.add(method);
      if (isCallExpression(node)) calls.push({ call: node, file });
      observeIndex(node, file, prepared.reading, effects);
      node.forEachChild(visit);
    };
    source.forEachChild(visit);
  }
  OPAQUE_PROTOCOLS.set(reading, opaque);
  for (const { call, file } of calls)
    observeCall(call, { file, reading: prepared.reading, effects }, opaque);
  INDICES.set(reading, effects);
}

/** Source-exposed callable or prototype dispatch cannot establish native read-only or flag behavior. */
export function regExpDispatchOpaque(method: string, reading: Reading): boolean {
  ensureRegExpIndices(reading);
  const opaque = OPAQUE_PROTOCOLS.get(reading);
  return opaque?.has('*') === true || opaque?.has(method) === true;
}

/** Receiver method/flag replacements and opaque handoffs are distinct from primitive index priming. */
export function regExpReceiverDispatchOpaque(pattern: Expression, reading: Reading): boolean {
  ensureRegExpIndices(reading);
  return INDICES.get(reading) !== null && RECEIVER_DISPATCH.get(reading)?.has(pattern) === true;
}

/** Default native indices stay positive zero only without a source-written nonzero or opaque effect. */
export function globalIndexMayReset(pattern: Expression, reading: Reading): boolean {
  ensureRegExpIndices(reading);
  const effects = INDICES.get(reading);
  if (effects === null) return false;
  return effects === undefined || effects.get(pattern) === true;
}

/** Explicit index writes and source-known calls retain their original pattern construction node. */
function observeIndex(node: Node, file: string, reading: WriteReading, effects: Effects): void {
  if (
    isBinaryExpression(node) &&
    isAssignmentOperator(node.operatorToken.kind) &&
    isMember(node.left)
  ) {
    observeAssignment(node.left, {
      value: node.right,
      plain: node.operatorToken.kind === SyntaxKind.EqualsToken,
      file,
      reading,
      effects,
    });
    return;
  }
  const operand = indexWrittenOperand(node);
  if (operand !== undefined && isMember(operand))
    observeAssignment(operand, { file, reading, effects });
  if (isNewExpression(node)) observeConstruction(node, file, reading, effects);
}

/** Unary observations remain read-only; only deletion and numeric updates write their operand. */
function indexWrittenOperand(node: Node): Expression | undefined {
  if (isDeleteExpression(node)) return node.expression;
  if (!isPrefixUnaryExpression(node) && !isPostfixUnaryExpression(node)) return undefined;
  return node.operator === SyntaxKind.PlusPlusToken || node.operator === SyntaxKind.MinusMinusToken
    ? node.operand
    : undefined;
}

/** Member syntax preserves the final written key without evaluating application property conversions. */
function isMember(node: Node): node is Expression & { readonly expression: Expression } {
  return isPropertyAccessExpression(node) || isElementAccessExpression(node);
}

/** Whole native pattern replacements are fresh only when the written source shows their construction. */
function observeAssignment(
  target: Expression & { readonly expression: Expression },
  scene: {
    readonly value?: Expression;
    readonly plain?: boolean;
    readonly file: string;
    readonly reading: WriteReading;
    readonly effects: Effects;
  },
): void {
  const { value, plain, file, reading, effects } = scene;
  const key =
    frameMemberName(target) ??
    (isElementAccessExpression(target)
      ? nativePatternSymbol(target.argumentExpression)
      : undefined);
  const inputs = patternsOf(target.expression, file, reading);
  if (key === 'lastIndex' || key === undefined || DISPATCH.has(key)) {
    const zero =
      key === 'lastIndex' &&
      plain === true &&
      value !== undefined &&
      Object.is(constantValue(value, initializerOf), 0);
    const dispatch = key !== 'lastIndex' || (value !== undefined && !framedQuietPrimitive(value));
    for (const pattern of inputs) {
      note(effects, pattern, !zero);
      if (dispatch) RECEIVER_DISPATCH.get(reading)?.add(pattern);
    }
  }
  const source = value === undefined ? undefined : nativeRegExpSource(value);
  const fresh = value !== undefined && source === unwrapped(value);
  for (const pattern of patternsOf(target, file, reading))
    if (pattern !== source && !fresh) noteOpaque(pattern, reading, effects);
}

/** Exact native text and symbol calls keep their reset, restore and clone boundaries. */
function observeCall(call: CallExpression, scene: Observation, opaque: ReadonlySet<string>): void {
  if (observeBorrowedCall(call, scene, opaque)) return;
  const handled = new Set<Expression>();
  if (observeTextCall(call, scene, handled)) return;
  const callee = unwrapped(call.expression);
  if (isMember(callee) && observeMemberCall(callee, scene, handled)) return;
  if (readonlyCreation(call)) return;
  observeArguments(call.arguments, scene, handled);
}

/** A closed borrowed protocol classifies its receiver before unrelated evaluated arguments. */
function observeBorrowedCall(
  call: CallExpression,
  scene: Observation,
  opaque: ReadonlySet<string>,
): boolean {
  const targets = nativeRegExpTargets(call, scene.reading);
  if (targets.length === 0 || opaque.has('*') || targets.some(({ method }) => opaque.has(method)))
    return false;
  const supplied = framedArgumentPrefix(call, call.arguments, Infinity);
  if (supplied.unknown || (supplied.alternatives?.length ?? 0) > 0) {
    opaqueProtocolReceivers(targets, scene);
    observeArguments(call.arguments, scene, new Set());
    return true;
  }
  const selected = new Set(targets.map(({ receiver }) => receiver));
  for (const target of targets) observeProtocolReceiver(target, scene);
  for (const argument of supplied.values)
    if (!selected.has(argument)) observeArguments([argument], scene, new Set());
  return true;
}

/** Unknown supplied positions keep each actual receiver and its descendants opaque. */
function opaqueProtocolReceivers(
  targets: ReturnType<typeof nativeRegExpTargets>,
  scene: Observation,
): void {
  for (const { receiver } of targets)
    for (const pattern of patternsOf(receiver, scene.file, scene.reading, true))
      noteOpaque(pattern, scene.reading, scene.effects);
}

/** One original receiver retains the same capture, native method and nested-input effect order. */
function observeProtocolReceiver(
  target: ReturnType<typeof nativeRegExpTargets>[number],
  scene: Observation,
): void {
  const { receiver, method, capture } = target;
  const patterns = patternsOf(receiver, scene.file, scene.reading);
  const handled = new Set(patterns);
  if (!capture) for (const pattern of patterns) methodEffect(pattern, method, scene.effects);
  for (const pattern of patternsOf(receiver, scene.file, scene.reading, true))
    if (!handled.has(pattern)) noteOpaque(pattern, scene.reading, scene.effects);
}

/** Exact text targets observe their selected protocol before any deeper opaque input effects. */
function observeTextCall(
  call: CallExpression,
  scene: Observation,
  handled: Set<Expression>,
): boolean {
  const { file, reading, effects } = scene;
  const textTargets = nativeTextPatternTargets(call);
  for (const { pattern: value, method } of textTargets) {
    for (const pattern of patternsOf(value, file, reading)) {
      handled.add(pattern);
      methodEffect(pattern, method, effects);
    }
  }
  if (textTargets.length === 0) return false;
  for (const { pattern: value } of textTargets)
    for (const pattern of patternsOf(value, file, reading, true))
      if (!handled.has(pattern)) noteOpaque(pattern, reading, effects);
  return true;
}

/** A recognized receiver protocol consumes its own receiver without exposing unrelated arguments. */
function observeMemberCall(
  callee: Expression & { readonly expression: Expression },
  scene: Observation,
  handled: Set<Expression>,
): boolean {
  const { file, reading, effects } = scene;
  const method =
    frameMemberName(callee) ??
    (isElementAccessExpression(callee)
      ? nativePatternSymbol(callee.argumentExpression)
      : undefined);
  const receivers = patternsOf(callee.expression, file, reading);
  for (const pattern of receivers) {
    handled.add(pattern);
    if (knownPatternMethod(method)) methodEffect(pattern, method, effects);
    else noteOpaque(pattern, reading, effects);
  }
  return receivers.length > 0 && knownPatternMethod(method);
}

/** Closed native method names keep their existing index, reset, restore and clone rules. */
function knownPatternMethod(method: string | undefined): method is string {
  return (
    method !== undefined && (READONLY.has(method) || INDEXING.has(method) || RESETTING.has(method))
  );
}

/** Unhandled arguments may expose every retained descendant to an opaque call. */
function observeArguments(
  given: readonly Expression[],
  scene: Observation,
  handled: ReadonlySet<Expression>,
): void {
  const { file, reading, effects } = scene;
  for (const argument of given) {
    const value = isSpreadElement(argument) ? argument.expression : argument;
    const patterns = patternsOf(value, file, reading, true);
    for (const pattern of patterns)
      if (!handled.has(pattern)) noteOpaque(pattern, reading, effects);
  }
}

/** An opaque constructor can prime a retained input; native Object and RegExp keep or copy it unchanged. */
function observeConstruction(
  creation: NewExpression,
  file: string,
  reading: WriteReading,
  effects: Effects,
): void {
  const path = nativeCallableSource(creation.expression).path?.join('.');
  if (path === 'Object' || path === 'RegExp') return;
  const given = creation.arguments;
  if (given === undefined) return;
  for (const argument of given)
    for (const pattern of patternsOf(argument, file, reading, true))
      noteOpaque(pattern, reading, effects);
}

/** Global match and replace end at positive zero; other changing or opaque methods may prime it. */
function methodEffect(pattern: Expression, method: string, effects: Effects): void {
  if (globalPatternResets(method, pattern)) {
    note(effects, pattern, false);
    return;
  }
  const changing =
    symbolPatternChanges(method, pattern) ||
    (INDEXING.has(method) && keepsPatternIndex(pattern)) ||
    (!READONLY.has(method) && !RESETTING.has(method) && !INDEXING.has(method));
  if (changing) note(effects, pattern, true);
}

/** Capturing a canonical text method does not invoke it; Object and RegExp merely keep or copy their input. */
function readonlyCreation(call: CallExpression): boolean {
  const path = nativeCallableSource(call.expression).path?.join('.');
  if (path === 'Object' || path === 'RegExp') return true;
  const callee = unwrapped(call.expression);
  if (!isMember(callee) || frameMemberName(callee) !== 'bind') return false;
  const target = nativeCallableSource(callee.expression).path;
  return (
    target?.slice(0, -1).join('.') === 'String.prototype' && TEXT_NATIVES.has(target.at(-1) ?? '')
  );
}

/** Own kept bindings and imported aliases converge on their original native source nodes. */
interface PatternValue {
  readonly value: Expression;
  readonly file: string;
}

/** Own kept bindings and imported aliases converge without losing native function-form RegExp identity. */
function patternsOf(
  value: Expression,
  file: string,
  reading: WriteReading,
  nested = false,
): readonly Expression[] {
  const pending: PatternValue[] = [{ value, file }];
  const seen = new Set<Expression>();
  const found = new Set<Expression>();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const actual = unwrapped(next.value);
    if (seen.has(actual)) continue;
    seen.add(actual);
    const direct = nativeRegExpSource(actual);
    if (direct !== undefined) retainPatterns([direct], found, pending);
    for (const held of heldByValue(actual, [], returnedContext())) {
      const roots =
        held.local === true
          ? [
              {
                holder: held.imported.specifier,
                name: held.imported.name,
                path: held.path,
                local: true as const,
              },
            ]
          : followed(held, next.file, { reading, seen: new Set() });
      for (const root of roots)
        retainPatterns(nativeRegExpSources(root, reading, nested), found, pending);
    }
  }
  return [...found];
}

/** Original imported input nodes keep their own lexical module when RegExp may return them unchanged. */
function retainPatterns(
  patterns: readonly Expression[],
  found: Set<Expression>,
  pending: PatternValue[],
): void {
  for (const pattern of patterns) {
    found.add(pattern);
    const input = nativeRegExpRetainedInput(pattern);
    if (input !== undefined) pending.push({ value: input, file: input.getSourceFile().fileName });
  }
}

/** One unproven nonzero effect cannot be erased by a later known reset without interpreting execution order. */
function note(effects: Effects, pattern: Expression, changed: boolean): void {
  effects.set(pattern, effects.get(pattern) === true || changed);
}

/** Unknown application work can replace native receiver dispatch beside changing its index. */
function noteOpaque(pattern: Expression, reading: Reading, effects: Effects): void {
  note(effects, pattern, true);
  RECEIVER_DISPATCH.get(reading)?.add(pattern);
}
