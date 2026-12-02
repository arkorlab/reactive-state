import {
  type CallExpression,
  type Expression,
  type Identifier,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isNewExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isSpreadElement,
  isTypeNode,
  isVariableDeclaration,
  type Node,
  type ParameterDeclaration,
  SyntaxKind,
  type TaggedTemplateExpression,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { containedFunctionSources } from './cross-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { handedValues } from './generator-yields.ts';
import { answersOf } from './kept-code.ts';
import { readsBinding } from './scope.ts';
import { branchArms } from './write-branch-arms.ts';
import { type CallFrame, frameInto, framesKey } from './write-call-frames.ts';
import { assignedTo, declaringOf, type Imported } from './write-declarations.ts';
import { formalArguments } from './write-return-arguments.ts';

/**
 * What the arguments of a call whose callee has an untraced answer (`untracedAnswer`) may supply
 * to that answer: the arguments themselves, native collection inputs they wrap, formals they read
 * from outer followed frames, and the answers of callables they hand.
 */

export interface UntracedValue {
  readonly value: Expression;
  readonly frames?: CallFrame | undefined;
}

export interface UntracedImport {
  readonly imported: Imported;
  readonly path: readonly string[];
  readonly from: string;
}

export interface UntracedArguments {
  readonly values: readonly UntracedValue[];
  readonly imports: readonly UntracedImport[];
}

const COLLECTION_CONSTRUCTORS: ReadonlySet<string> = new Set(['Map', 'Set', 'WeakMap', 'WeakRef']);
const COLLECTION_MUTATORS: ReadonlySet<string> = new Set([
  'add',
  'fill',
  'push',
  'set',
  'splice',
  'unshift',
]);
const MEMBER_WRITE_OPERATORS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);

const MUTATOR_INPUTS = new WeakMap<
  ParameterDeclaration | VariableDeclaration,
  readonly Expression[]
>();

/** What a source callable handed inside an argument may answer at the call's await boundary. */
function callableBodyAnswers(fn: Node, awaited: boolean): readonly Expression[] {
  const callable = fn as Node & {
    readonly asteriskToken?: Node;
    readonly modifiers?: readonly Node[];
  };
  if (callable.asteriskToken !== undefined) return [];
  const asyncFn =
    callable.modifiers?.some((modifier) => modifier.kind === SyntaxKind.AsyncKeyword) === true;
  return !awaited && asyncFn ? [] : answersOf(fn);
}

/** Whether `node` reads any runtime identifier declared by `bindings`. */
function readsAnyBinding(node: Node, bindings: ReadonlySet<Node>): boolean {
  for (const each of runtimeReads(node)) {
    const declared = declaringOf(each)?.variable;
    if (declared !== undefined && declared.name !== each && bindings.has(declared)) return true;
  }
  return false;
}

/** The runtime binding reads in a subtree, in their original syntax order. */
function* runtimeReads(node: Node): Iterable<Identifier> {
  const pending = [node];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (isTypeNode(each)) continue;
    if (isIdentifier(each) && readsBinding(each)) yield each;
    const children: Node[] = [];
    each.forEachChild((child) => {
      children.push(child);
    });
    pending.push(...children.toReversed());
  }
}

/** Whether `declaration` is initialized or assigned from an expression reading `bindings`. */
function derivedDeclarationOf(
  declaration: VariableDeclaration,
  bindings: ReadonlySet<Node>,
): boolean {
  if (declaration.initializer !== undefined && readsAnyBinding(declaration.initializer, bindings)) {
    return true;
  }
  return assignedTo(declaration).some((each) => readsAnyBinding(each.value, bindings));
}

/** `variable` together with local declarations in `scope` derived from `variable`. */
function derivedBindingsIn(
  variable: ParameterDeclaration | VariableDeclaration,
  scope: Node,
): ReadonlySet<Node> {
  const bindings = new Set<Node>([variable]);
  const declarations: VariableDeclaration[] = [];
  const pending: Node[] = [scope];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (isTypeNode(each)) continue;
    if (isVariableDeclaration(each)) declarations.push(each);
    each.forEachChild((child) => {
      pending.push(child);
    });
  }
  let added = true;
  while (added) {
    added = false;
    for (const declaration of declarations) {
      if (!bindings.has(declaration) && derivedDeclarationOf(declaration, bindings)) {
        bindings.add(declaration);
        added = true;
      }
    }
  }
  return bindings;
}

/** Arguments passed to mutating collection calls on an expression reading `bindings`. */
function mutatorCallInputs(
  call: CallExpression,
  bindings: ReadonlySet<Node>,
): readonly Expression[] {
  const callee = unwrapped(call.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return [];
  const method = frameMemberName(callee);
  if (method === undefined || !COLLECTION_MUTATORS.has(method)) return [];
  return readsAnyBinding(callee.expression, bindings)
    ? call.arguments.map((each) => (isSpreadElement(each) ? each.expression : each))
    : [];
}

/** Right-hand value of a member write whose receiver reads `bindings`. */
function memberWriteInputs(node: Node, bindings: ReadonlySet<Node>): readonly Expression[] {
  if (!isBinaryExpression(node) || !MEMBER_WRITE_OPERATORS.has(node.operatorToken.kind)) return [];
  const left = unwrapped(node.left);
  if (!isPropertyAccessExpression(left) && !isElementAccessExpression(left)) return [];
  return readsAnyBinding(left.expression, bindings) ? [node.right] : [];
}

/** Collection mutator and member-write inputs onto `variable` or its derived aliases in scope. */
function mutatedCollectionInputs(
  variable: ParameterDeclaration | VariableDeclaration,
): readonly Expression[] {
  const known = MUTATOR_INPUTS.get(variable);
  if (known !== undefined) return known;
  const scope = isParameterDeclaration(variable) ? variable.parent : variable.getSourceFile();
  const bindings = derivedBindingsIn(variable, scope);
  const found: Expression[] = [];
  const pending: Node[] = [scope];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (isTypeNode(each)) continue;
    if (isCallExpression(each)) found.push(...mutatorCallInputs(each, bindings));
    else found.push(...memberWriteInputs(each, bindings));
    each.forEachChild((child) => {
      pending.push(child);
    });
  }
  MUTATOR_INPUTS.set(variable, found);
  return found;
}

/** A collection chain retains its receiver and the inputs its mutator can store. */
function chainedCollectionInputs(call: CallExpression): readonly Expression[] {
  const callee = unwrapped(call.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return [];
  const method = frameMemberName(callee);
  if (method !== 'set' && method !== 'add' && method !== 'fill') return [];
  const given = method === 'fill' ? call.arguments.slice(0, 1) : call.arguments;
  return [
    callee.expression,
    ...given.map((each) => (isSpreadElement(each) ? each.expression : each)),
  ];
}

/**
 * Native collection constructor and mutator inputs that `heldByValue` leaves wrapped; of a branching
 * value, `flag ? new Map(…) : new Map(…)`, those of each arm.
 */
function collectionInputs(value: Expression): readonly Expression[] {
  const arms = branchArms(value);
  if (arms !== undefined) return arms;
  if (isNewExpression(value) && framedNativeConstructor(value.expression, COLLECTION_CONSTRUCTORS))
    return (value.arguments ?? []).map((each) => (isSpreadElement(each) ? each.expression : each));
  if (isCallExpression(value)) return chainedCollectionInputs(value);
  if (!isIdentifier(value)) return [];
  const variable = declaringOf(value)?.variable;
  if (variable === undefined) return [];
  if (isParameterDeclaration(variable)) return mutatedCollectionInputs(variable);
  if (!isVariableDeclaration(variable)) return [];
  const initial = variable.initializer === undefined ? [] : [variable.initializer];
  return [
    ...initial,
    ...assignedTo(variable).map((each) => each.value),
    ...mutatedCollectionInputs(variable),
  ];
}

/** What a single formal identifier read inside an argument stands for in `frames`. */
function formalActualsOf(name: Identifier, frames: CallFrame): readonly UntracedValue[] {
  const variable = declaringOf(name)?.variable;
  if (variable === undefined || !isParameterDeclaration(variable)) return [];
  const frame = frameInto(frames, variable.parent);
  if (frame === undefined) return [];
  const actuals = formalArguments(variable.parent, { name, path: [], elements: false }, frame.call);
  return actuals.map((actual) => ({ value: actual.value, frames: frame.outer }));
}

/** Outer-frame actuals for any followed formal read anywhere inside `node`. */
function formalInputs(node: Node, frames: CallFrame | undefined): readonly UntracedValue[] {
  if (frames === undefined) return [];
  const found: UntracedValue[] = [];
  for (const each of runtimeReads(node)) found.push(...formalActualsOf(each, frames));
  return found;
}

/** Source and imported callables in `value`, including methods of constructed source classes. */
function callableSourcesOf(value: Expression): ReturnType<typeof containedFunctionSources> {
  const direct = containedFunctionSources(value);
  if (!isNewExpression(value)) return direct;
  const constructed = containedFunctionSources(value.expression);
  return {
    functions: [...direct.functions, ...constructed.functions],
    imports: [...direct.imports, ...constructed.imports],
  };
}

/** Enqueue unseen callable answers and record unseen callable import edges from `at`. */
function recordCallableSources(
  at: Expression,
  frames: CallFrame | undefined,
  awaited: boolean,
  state: {
    readonly pending: UntracedValue[];
    readonly imports: UntracedImport[];
    readonly seenFunctions: Map<Node, Set<string>>;
    readonly seenImports: Set<string>;
  },
): void {
  const from = at.getSourceFile().fileName;
  const sources = callableSourcesOf(at);
  for (const edge of sources.imports) {
    const key = JSON.stringify([from, edge.imported, edge.path]);
    if (state.seenImports.has(key)) continue;
    state.seenImports.add(key);
    state.imports.push({ ...edge, from });
  }
  const chain = JSON.stringify(framesKey(frames));
  for (const fn of sources.functions) {
    const seen = state.seenFunctions.get(fn) ?? new Set<string>();
    if (seen.has(chain)) continue;
    state.seenFunctions.set(fn, seen.add(chain));
    state.pending.push(...callableBodyAnswers(fn, awaited).map((value) => ({ value, frames })));
  }
}

/** Every value and callable import an invocation's arguments may supply to an untraced answer. */
export function untracedArguments(
  call: CallExpression | TaggedTemplateExpression,
  awaited: boolean,
  frames?: CallFrame,
): UntracedArguments {
  const pending: UntracedValue[] = handedValues(call).map((value) => ({ value, frames }));
  const seenValues = new Set<string>();
  const seenFunctions = new Map<Node, Set<string>>();
  const seenImports = new Set<string>();
  const values: UntracedValue[] = [];
  const imports: UntracedImport[] = [];
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    const at = unwrapped(item.value);
    const from = at.getSourceFile().fileName;
    const key = JSON.stringify([from, at.pos, at.end, framesKey(item.frames)]);
    if (seenValues.has(key)) continue;
    seenValues.add(key);
    values.push({ value: at, frames: item.frames });
    pending.push(
      ...collectionInputs(at).map((value) => ({ value, frames: item.frames })),
      ...formalInputs(at, item.frames),
    );
    recordCallableSources(at, item.frames, awaited, {
      pending,
      imports,
      seenFunctions,
      seenImports,
    });
  }
  return { values, imports };
}
