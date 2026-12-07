import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isAwaitExpression,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isDeleteExpression,
  isElementAccessExpression,
  isExpression,
  isExpressionWithTypeArguments,
  isForInStatement,
  isForOfStatement,
  isIdentifier,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isShorthandPropertyAssignment,
  isSignatureDeclaration,
  isSourceFile,
  isSpreadElement,
  isTaggedTemplateExpression,
  isTypeOfExpression,
  isVariableDeclaration,
  isVariableDeclarationList,
  type Node,
  type ParameterDeclaration,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf, useOf } from './code-globals.ts';
import { functionSources } from './cross-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { isTypeOnly, readsBinding } from './scope.ts';
import { assignedTo, declaringOf, type Variable } from './write-declarations.ts';
import { membersGiven } from './write-members.ts';
import { type LeafValues, tracedNativeReceiver } from './write-traced-native-calls.ts';

/**
 * Whether a formal parameter — and every whole `const` alias of it within its declaring function —
 * is read only by non-mutating operations that neither alter nor expose the caller's collection or
 * its held elements.
 */

interface FormalUseContext {
  readonly leaf: Node;
  readonly owner: Node;
  readonly nativeLeaves?: LeafValues | undefined;
  /** The source callbacks whose parameters are being proven around this use. */
  readonly active?: ReadonlySet<Node>;
  /** The bindings hold values of any kind, whose own methods may act on them: no call is the language's. */
  readonly arbitrary?: true;
}

const NO_CALLBACKS: ReadonlySet<Node> = new Set();

const CALLBACK_LIMIT = { element: 2, reducer: 3 } as const;

const ASSIGNMENT_OPERATORS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.AmpersandEqualsToken,
  SyntaxKind.AsteriskAsteriskEqualsToken,
  SyntaxKind.AsteriskEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.BarEqualsToken,
  SyntaxKind.CaretEqualsToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.GreaterThanGreaterThanEqualsToken,
  SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken,
  SyntaxKind.LessThanLessThanEqualsToken,
  SyntaxKind.MinusEqualsToken,
  SyntaxKind.PercentEqualsToken,
  SyntaxKind.PlusEqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
  SyntaxKind.SlashEqualsToken,
]);

const EITHER_OPERATORS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionToken,
]);

const STRICT_EQUALITY_OPERATORS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.ExclamationEqualsEqualsToken,
]);

const READONLY_PROPERTIES: ReadonlySet<string> = new Set(['length', 'size']);

const PRIMITIVE_METHODS: ReadonlySet<string> = new Set([
  'charAt',
  'charCodeAt',
  'codePointAt',
  'endsWith',
  'has',
  'includes',
  'indexOf',
  'isDisjointFrom',
  'isSubsetOf',
  'isSupersetOf',
  'isWellFormed',
  'lastIndexOf',
  'localeCompare',
  'normalize',
  'padEnd',
  'padStart',
  'repeat',
  'startsWith',
  'substring',
  'toExponential',
  'toFixed',
  'toLocaleLowerCase',
  'toLocaleUpperCase',
  'toLowerCase',
  'toPrecision',
  'toUpperCase',
  'toWellFormed',
  'trim',
  'trimEnd',
  'trimStart',
]);

const LEAF_STRING_METHODS: ReadonlySet<string> = new Set(['join', 'toLocaleString', 'toString']);

const COPY_METHODS: ReadonlySet<string> = new Set([
  'concat',
  'entries',
  'flat',
  'keys',
  'slice',
  'toReversed',
  'toSpliced',
  'values',
  'with',
]);

const ELEMENT_METHODS: ReadonlySet<string> = new Set(['at', 'get']);

const PRIMITIVE_CALLBACK_READERS: ReadonlySet<string> = new Set([
  'every',
  'findIndex',
  'findLastIndex',
  'some',
]);

const COPY_CALLBACK_READERS: ReadonlySet<string> = new Set([
  'filter',
  'flatMap',
  'map',
  'toSorted',
]);

const CALLBACK_READERS: ReadonlyMap<string, number> = new Map([
  ['every', CALLBACK_LIMIT.element],
  ['filter', CALLBACK_LIMIT.element],
  ['find', CALLBACK_LIMIT.element],
  ['findIndex', CALLBACK_LIMIT.element],
  ['findLast', CALLBACK_LIMIT.element],
  ['findLastIndex', CALLBACK_LIMIT.element],
  ['flatMap', CALLBACK_LIMIT.element],
  ['map', CALLBACK_LIMIT.element],
  ['reduce', CALLBACK_LIMIT.reducer],
  ['reduceRight', CALLBACK_LIMIT.reducer],
  ['some', CALLBACK_LIMIT.element],
  ['toSorted', CALLBACK_LIMIT.element],
]);

/** Nearest enclosing callable declaration or expression around `node`. */
function enclosingCallable(node: Node): Node | undefined {
  for (let at: Node = node.parent; !isSourceFile(at); at = at.parent) {
    if (isSignatureDeclaration(at)) return at;
  }
  return undefined;
}

/** Whether `each` begins a nested non-arrow callable with its own `arguments` binding. */
function nestedArgumentsScope(each: Node, root: Node): boolean {
  return each !== root && isSignatureDeclaration(each) && !isArrowFunction(each);
}

/** Whether non-arrow `fn` reads its own implicit `arguments` object outside nested functions. */
function readsOwnArguments(fn: Node): boolean {
  if (isArrowFunction(fn)) return false;
  const pending: Node[] = [fn];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (isTypeOnly(each) || nestedArgumentsScope(each, fn)) continue;
    if (
      isIdentifier(each) &&
      each.text === 'arguments' &&
      readsBinding(each) &&
      declaringOf(each) === undefined
    )
      return true;
    each.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

/** Runtime parameters of `fn`, excluding an erased leading `this` parameter. */
function runtimeParameters(fn: Node): readonly ParameterDeclaration[] {
  const { parameters = [] } = fn as { readonly parameters?: readonly ParameterDeclaration[] };
  return parameters.filter((each) => !(isIdentifier(each.name) && each.name.text === 'this'));
}

/** Whether callback parameter `param` of `fn` stays unassigned, unmutated, and unexposed. */
function unmutatedCallbackParameter(
  param: ParameterDeclaration,
  fn: Node,
  active: ReadonlySet<Node>,
): boolean {
  if (
    param.dotDotDotToken !== undefined ||
    !isIdentifier(param.name) ||
    param.initializer !== undefined ||
    assignedTo(param).length > 0 ||
    membersGiven(param.name).length > 0
  )
    return false;
  const context = { leaf: fn, owner: fn, active, arbitrary: true } as const;
  return allFormalUsesReadonly(formalBindingsIn(param), context);
}

/**
 * Whether source callback `fn` neither binds the receiver array nor mutates passed elements; not one
 * that is already being proven (`active`), which would vouch for itself through its own reader calls.
 */
function unbindingCallback(fn: Node, limit: number, active: ReadonlySet<Node>): boolean {
  if (active.has(fn)) return false;
  const params = runtimeParameters(fn);
  const around = new Set([...active, fn]);
  return (
    params.length <= limit &&
    !readsOwnArguments(fn) &&
    params.every((each) => unmutatedCallbackParameter(each, fn, around))
  );
}

/** Whether callback `argument` resolves solely to source functions that keep elements unmutated. */
function safeReaderCallback(
  argument: Expression | undefined,
  limit: number,
  active: ReadonlySet<Node>,
): boolean {
  if (argument === undefined) return false;
  const value = unwrapped(argument);
  const { functions, imports, opaque } = functionSources(value, [], 'complete');
  return (
    !opaque &&
    functions.length > 0 &&
    imports.length === 0 &&
    functions.every((fn) => unbindingCallback(fn, limit, active))
  );
}

/** Whether `node` sits inside an array or object destructuring assignment or loop target. */
function patternWriteTarget(node: Node): boolean {
  let { at: current, parent } = useOf(node);
  while (
    isArrayLiteralExpression(parent) ||
    isObjectLiteralExpression(parent) ||
    isPropertyAssignment(parent) ||
    isShorthandPropertyAssignment(parent) ||
    isSpreadElement(parent)
  ) {
    ({ at: current, parent } = useOf(parent));
  }
  if (
    (isForInStatement(parent) || isForOfStatement(parent)) &&
    Object.is(parent.initializer, current)
  )
    return true;
  return (
    isBinaryExpression(parent) &&
    Object.is(parent.left, current) &&
    ASSIGNMENT_OPERATORS.has(parent.operatorToken.kind)
  );
}

/** Whether `member` is mutated, deleted, or assigned through a pattern by `parent`. */
function writtenPropertyTarget(member: Node, parent: Node): boolean {
  if (isDeleteExpression(parent)) return true;
  if (isPrefixUnaryExpression(parent) || isPostfixUnaryExpression(parent)) {
    return (
      parent.operator === SyntaxKind.PlusPlusToken || parent.operator === SyntaxKind.MinusMinusToken
    );
  }
  return patternWriteTarget(member);
}

/** Whether `at` is directly returned as the answer of `owner` itself. */
function directReturnOfOwner(at: Expression, parent: Node, owner: Node): boolean {
  if (isArrowFunction(parent)) return parent === owner && Object.is(parent.body, at);
  if (!isReturnStatement(parent) || parent.expression === undefined || parent.expression !== at) {
    return false;
  }
  const callable = enclosingCallable(parent);
  return callable !== undefined && callable === owner;
}

/** Next outer expression when `parent` forwards `at` without invoking methods or mutating it. */
function nextElementWrapper(at: Expression, parent: Node): Expression | undefined {
  if (isAwaitExpression(parent)) return parent;
  if (isConditionalExpression(parent) && (parent.whenTrue === at || parent.whenFalse === at)) {
    return parent;
  }
  if (isBinaryExpression(parent) && EITHER_OPERATORS.has(parent.operatorToken.kind)) return parent;
  if (
    (!isPropertyAccessExpression(parent) && !isElementAccessExpression(parent)) ||
    parent.expression !== at
  )
    return undefined;
  const { at: member, parent: memberParent } = useOf(parent);
  if (isCallExpression(memberParent) && memberParent.expression === member) return undefined;
  return writtenPropertyTarget(member, memberParent) ? undefined : parent;
}

/** Whether an unproven element expression `value` flows only into `owner`'s return or `===/!==`. */
function returnedElementUse(value: Expression, owner: Node): boolean {
  let current: Expression = value;
  for (;;) {
    const { at, parent } = useOf(current);
    if (!isExpression(at)) return false;
    if (directReturnOfOwner(at, parent, owner)) return true;
    if (isBinaryExpression(parent) && STRICT_EQUALITY_OPERATORS.has(parent.operatorToken.kind)) {
      return true;
    }
    const next = nextElementWrapper(at, parent);
    if (next === undefined) return false;
    current = next;
  }
}

/** A generic instantiation retains the member's receiver when invoked directly. */
function memberUseOf(member: Expression): ReturnType<typeof useOf> {
  let use = useOf(member);
  while (isExpressionWithTypeArguments(use.parent) && use.parent.expression === use.at) {
    use = useOf(use.parent);
  }
  return use;
}

/** Whether a fresh collection copy or iterator `value` stays unmutated and unexposed in `owner`. */
function readonlyCopyUse(value: Expression, context: FormalUseContext): boolean {
  let { at, parent } = useOf(value);
  while (isSpreadElement(parent) && isArrayLiteralExpression(parent.parent)) {
    ({ at, parent } = useOf(parent.parent));
  }
  if (!isExpression(at)) return false;
  if (
    (!isPropertyAccessExpression(parent) && !isElementAccessExpression(parent)) ||
    parent.expression !== at
  )
    return returnedElementUse(at, context.owner);
  const { at: member, parent: memberParent } = memberUseOf(parent);
  if (isCallExpression(memberParent) && memberParent.expression === member) {
    return readonlyMethodCall(parent, memberParent, context);
  }
  if (isTaggedTemplateExpression(memberParent) && memberParent.tag === member) return false;
  if (writtenPropertyTarget(member, memberParent)) return false;
  if (isPropertyAccessExpression(parent) && READONLY_PROPERTIES.has(parent.name.text)) {
    return true;
  }
  return returnedElementUse(parent, context.owner);
}

/** Whether a callback-taking reader `method` keeps both the receiver and its result unmutated. */
function readonlyCallbackCall(
  method: string,
  call: CallExpression,
  context: FormalUseContext,
): boolean {
  const limit = CALLBACK_READERS.get(method);
  if (limit === undefined) return false;
  if (!safeReaderCallback(call.arguments[0], limit, context.active ?? NO_CALLBACKS)) return false;
  if (PRIMITIVE_CALLBACK_READERS.has(method)) return true;
  if (COPY_CALLBACK_READERS.has(method)) return readonlyCopyUse(call, context);
  return returnedElementUse(call, context.owner);
}

/** Whether `call` on `member` reads the receiver without mutating or exposing it or its items. */
function readonlyMethodCall(
  member: Node,
  call: CallExpression,
  context: FormalUseContext,
): boolean {
  if (context.arbitrary === true || call.arguments.some((each) => isSpreadElement(each)))
    return false;
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return false;
  const method = frameMemberName(member);
  if (method === undefined || context.nativeLeaves === undefined) return false;
  if (!tracedNativeReceiver(call, member.expression, method, context.nativeLeaves)) return false;
  if (PRIMITIVE_METHODS.has(method)) return true;
  if (LEAF_STRING_METHODS.has(method)) return Object.is(call, context.leaf);
  if (COPY_METHODS.has(method)) return readonlyCopyUse(call, context);
  if (ELEMENT_METHODS.has(method)) return returnedElementUse(call, context.owner);
  return readonlyCallbackCall(method, call, context);
}

/** Whether member access `parent` on `at` reads a safe method or non-mutated length/size. */
function readonlyMemberUse(parent: Node, at: Node, context: FormalUseContext): boolean {
  if (
    (!isPropertyAccessExpression(parent) && !isElementAccessExpression(parent)) ||
    parent.expression !== at
  )
    return false;
  const { at: member, parent: memberParent } = memberUseOf(parent);
  if (isCallExpression(memberParent) && memberParent.expression === member) {
    return readonlyMethodCall(parent, memberParent, context);
  }
  if (isTaggedTemplateExpression(memberParent) && memberParent.tag === member) return false;
  return (
    isPropertyAccessExpression(parent) &&
    READONLY_PROPERTIES.has(parent.name.text) &&
    !writtenPropertyTarget(member, memberParent)
  );
}

/** Whether `parent` is a single-argument `Array.isArray(at)` check. */
function arrayIsArrayArgument(parent: Node, at: Expression): boolean {
  if (
    !isCallExpression(parent) ||
    globalPathOf(unwrapped(parent.expression))?.join('.') !== 'Array.isArray' ||
    parent.arguments.length !== 1
  )
    return false;
  const first = parent.arguments[0];
  return first !== undefined && first === at;
}

/** Whether `ref` uses a binding in `bindings` only as an unmutated, unexposed formal receiver. */
function readonlyFormalUse(
  ref: Identifier,
  bindings: ReadonlySet<Node>,
  context: FormalUseContext,
): boolean {
  const { at, parent } = useOf(ref);
  if (!isExpression(at)) return false;
  if (
    isVariableDeclaration(parent) &&
    parent.initializer !== undefined &&
    parent.initializer === at &&
    bindings.has(parent)
  )
    return true;
  if (directReturnOfOwner(at, parent, context.owner)) return true;
  if (readonlyMemberUse(parent, at, context)) return true;
  if (isTypeOfExpression(parent)) return true;
  if (isBinaryExpression(parent) && STRICT_EQUALITY_OPERATORS.has(parent.operatorToken.kind)) {
    return true;
  }
  return arrayIsArrayArgument(parent, at);
}

/** The source binding of an unmutated `const` alias with a whole initializer. */
function constAliasSource(declaration: VariableDeclaration): Variable | undefined {
  if (
    !isIdentifier(declaration.name) ||
    declaration.initializer === undefined ||
    !isVariableDeclarationList(declaration.parent) ||
    !/^const\b/u.test(declaration.parent.getText(declaration.getSourceFile())) ||
    assignedTo(declaration).length > 0 ||
    membersGiven(declaration.name).length > 0
  )
    return undefined;
  const source = unwrapped(declaration.initializer);
  return isIdentifier(source) && readsBinding(source) ? declaringOf(source)?.variable : undefined;
}

type FormalAliasIndex = ReadonlyMap<Variable, readonly VariableDeclaration[]>;
const ALIASES_BY_OWNER = new WeakMap<Node, FormalAliasIndex>();
const BINDINGS_BY_FORMAL = new WeakMap<ParameterDeclaration, ReadonlySet<Node>>();

/** A callable's const alias links indexed by their source bindings. */
function formalAliasesIn(owner: Node): FormalAliasIndex {
  const known = ALIASES_BY_OWNER.get(owner);
  if (known !== undefined) return known;
  const aliases = new Map<Variable, VariableDeclaration[]>();
  const pending: Node[] = [owner];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (isTypeOnly(each)) continue;
    if (isVariableDeclaration(each)) {
      const source = constAliasSource(each);
      if (source !== undefined) {
        const linked = aliases.get(source);
        if (linked === undefined) aliases.set(source, [each]);
        else linked.push(each);
      }
    }
    each.forEachChild((child) => {
      pending.push(child);
    });
  }
  ALIASES_BY_OWNER.set(owner, aliases);
  return aliases;
}

/** A formal and every whole const alias reachable through its callable's indexed links. */
function formalBindingsIn(formal: ParameterDeclaration): ReadonlySet<Node> {
  const known = BINDINGS_BY_FORMAL.get(formal);
  if (known !== undefined) return known;
  const aliases = formalAliasesIn(formal.parent);
  const bindings = new Set<Variable>();
  const pending: Variable[] = [formal];
  for (let binding = pending.pop(); binding !== undefined; binding = pending.pop()) {
    if (bindings.has(binding)) continue;
    bindings.add(binding);
    const linked = aliases.get(binding) ?? [];
    for (const alias of linked) pending.push(alias);
  }
  BINDINGS_BY_FORMAL.set(formal, bindings);
  return bindings;
}

/** Whether every reference to `bindings` inside `owner` stays read-only and unexposed. */
function allFormalUsesReadonly(bindings: ReadonlySet<Node>, context: FormalUseContext): boolean {
  const pending: Node[] = [context.owner];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (isTypeOnly(each)) continue;
    if (isIdentifier(each) && readsBinding(each)) {
      const target = declaringOf(each)?.variable;
      if (
        target !== undefined &&
        !Object.is(target.name, each) &&
        bindings.has(target) &&
        !readonlyFormalUse(each, bindings, context)
      )
        return false;
    }
    each.forEachChild((child) => {
      pending.push(child);
    });
  }
  return true;
}

/** Native receiver checks can read the caller's actual from any whole alias of the formal. */
function actualLeaves(actual: Expression, bindings: ReadonlySet<Node>): LeafValues {
  const given = [unwrapped(actual)];
  return (value) => {
    const at = unwrapped(value);
    const binding = isIdentifier(at) ? declaringOf(at)?.variable : undefined;
    return binding !== undefined && bindings.has(binding) ? given : [at];
  };
}

/** Whether `name` reads an undefaulted formal parameter that `name`'s function never mutates. */
export function unmutatedFormal(name: Identifier, leaf: Node, actual?: Expression): boolean {
  const variable = declaringOf(name)?.variable;
  if (
    variable === undefined ||
    !isParameterDeclaration(variable) ||
    !isIdentifier(variable.name) ||
    variable.dotDotDotToken !== undefined ||
    variable.initializer !== undefined ||
    assignedTo(variable).length > 0 ||
    membersGiven(variable.name).length > 0
  )
    return false;
  const owner = variable.parent;
  if (readsOwnArguments(owner)) return false;
  const bindings = formalBindingsIn(variable);
  const nativeLeaves = actual === undefined ? undefined : actualLeaves(actual, bindings);
  return allFormalUsesReadonly(bindings, { leaf, owner, nativeLeaves });
}
