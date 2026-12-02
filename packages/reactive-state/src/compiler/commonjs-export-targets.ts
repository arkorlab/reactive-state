import {
  type ArrowFunction,
  type CallExpression,
  type ClassLikeDeclaration,
  type Expression,
  type FunctionDeclaration,
  type FunctionExpression,
  type Identifier,
  isBinaryExpression,
  isDecorator,
  isParameterDeclaration,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isClassStaticBlockDeclaration,
  isComputedPropertyName,
  isElementAccessExpression,
  isExpression,
  isExpressionStatement,
  isArrowFunction,
  isConstructorDeclaration,
  isExpressionWithTypeArguments,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isMethodDeclaration,
  isSetAccessorDeclaration,
  isSpreadElement,
  isIdentifier,
  isModuleDeclaration,
  isPropertyAccessExpression,
  isPropertyDeclaration,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  type ModuleDeclaration,
  type Node,
  type Statement,
  SyntaxKind,
} from 'typescript/ast';

import { calledMember, literalName, unwrapped } from './bounded.ts';
import { reflectSetPublications } from './commonjs-set-publications.ts';
import { literalKey } from './exported-values.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeArguments } from './framed-native-arguments.ts';
import { outermost } from './framed-written-targets.ts';
import { immediateBody } from './immediate-body.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { assignedTo, type Keys, readsGlobal, visibleDeclarationAt } from './write-declarations.ts';

interface CommonJSExport {
  readonly value: Expression;
  readonly path: Keys;
  readonly descriptor?: 'value' | 'map';
  readonly whole?: true;
}

const cached = new WeakMap<Statement, readonly CommonJSExport[]>();
const METHODS = {
  assign: 'Object.assign',
  defineProperties: 'Object.defineProperties',
  defineProperty: 'Object.defineProperty',
  reflectDefineProperty: 'Reflect.defineProperty',
  reflectSet: 'Reflect.set',
} as const;
const CALL_PUBLICATIONS: ReadonlySet<string> = new Set(Object.values(METHODS));
const ARGUMENTS = { descriptorSlots: 3 } as const;
const PUBLISHES_VALUE = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);

/** These written argument values cannot select a parameter's undefined default. */
const DEFINED_ARGUMENTS = new Set([
  SyntaxKind.ArrayLiteralExpression,
  SyntaxKind.ArrowFunction,
  SyntaxKind.BigIntLiteral,
  SyntaxKind.ClassExpression,
  SyntaxKind.FalseKeyword,
  SyntaxKind.FunctionExpression,
  SyntaxKind.NewExpression,
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.NullKeyword,
  SyntaxKind.NumericLiteral,
  SyntaxKind.ObjectLiteralExpression,
  SyntaxKind.StringLiteral,
  SyntaxKind.TemplateExpression,
  SyntaxKind.TrueKeyword,
]);

/** Only whole immutable lexical bindings retain their original export-target identity. */
function exportAlias(node: Expression): Expression | undefined {
  if (!isIdentifier(node)) return undefined;
  const selected = frameBindingOf(node);
  if (selected === undefined || selected.keys.length > 0) return undefined;
  const { binding } = selected;
  return isVariableDeclaration(binding) &&
    isIdentifier(binding.name) &&
    isVariableDeclarationList(binding.parent) &&
    /^const\b/u.test(binding.parent.getText())
    ? binding.initializer
    : undefined;
}

/** The exported member selected by an unshadowed CommonJS target, with unknown keys retained. */
function exportedPath(node: Expression, whole = false): Keys | undefined {
  const path: (string | undefined)[] = [];
  const seen = new Set<Expression>();
  let at = unwrapped(node);
  for (;;) {
    if (seen.has(at)) return undefined;
    seen.add(at);
    if (isPropertyAccessExpression(at) || isElementAccessExpression(at)) {
      path.unshift(isPropertyAccessExpression(at) ? at.name.text : literalName(at));
      at = unwrapped(at.expression);
      continue;
    }
    if (!isIdentifier(at)) return undefined;
    if (readsGlobal(at)) return globalExportPath(at.text, path, whole);
    const alias = exportAlias(at);
    if (alias === undefined) return undefined;
    at = unwrapped(alias);
  }
}

/** The original global export root keeps whole-object and unknown-member selection unchanged. */
function globalExportPath(name: string, path: Keys, whole: boolean): Keys | undefined {
  if (name === 'exports') return whole || path.length > 0 ? path : undefined;
  if (name !== 'module' || path.length === 0) return undefined;
  return path[0] === 'exports' || path[0] === undefined ? path.slice(1) : undefined;
}

/** Fixed tuples retain source paths; unresolved spread containers retain all visible imports. */
function assignedExports(
  call: CallExpression,
  given: readonly Expression[],
  path: Keys,
): readonly CommonJSExport[] {
  const pending = given.toReversed();
  const seen = new Set<Expression>();
  const found: CommonJSExport[] = [];
  let needsTarget = true;
  for (let argument = pending.pop(); argument !== undefined; argument = pending.pop()) {
    if (isSpreadElement(argument)) {
      if (seen.has(argument)) continue;
      seen.add(argument);
      const values = framedAppliedArguments(call, argument.expression);
      if (values !== undefined) {
        pending.push(...values.toReversed());
        continue;
      }
      found.push({ value: argument.expression, path, whole: true });
    } else if (!needsTarget && !seen.has(argument)) {
      seen.add(argument);
      found.push({ value: argument, path });
    }
    needsTarget = false;
  }
  return [...found, { value: call, path }];
}

/** Native descriptor calls retain possible key and descriptor slots without shifting past spreads. */
function descriptorExports(
  call: CallExpression,
  method: string,
  given: readonly Expression[],
  path: Keys,
): readonly CommonJSExport[] {
  const second = nativeArgumentAt(call, given, 1);
  const count = method === METHODS.defineProperties ? 2 : ARGUMENTS.descriptorSlots;
  const selected = framedArgumentPrefix(call, given, count);
  const whole = selected.unknown ? { whole: true as const } : {};
  if (method === METHODS.defineProperties) {
    return second.map((value) => ({ value, path, descriptor: 'map', ...whole }));
  }
  if (method !== METHODS.defineProperty && method !== METHODS.reflectDefineProperty) return [];
  const descriptors = nativeArgumentAt(call, given, 2);
  return second.flatMap((key) => {
    return descriptors.map((value) => {
      return {
        value,
        path: [...path, literalKey(unwrapped(key))],
        descriptor: 'value' as const,
        ...whole,
      };
    });
  });
}

interface NativePublication {
  readonly method: string;
  readonly given: readonly Expression[];
}

/** The existing native owner proof retains the publisher's lexical meaning through wrappers. */
function publicationMethod(source: Expression): string | undefined {
  const member = calledMember(unwrapped(source));
  const receiver = member === undefined ? undefined : unwrapped(member.of);
  if (member === undefined || receiver === undefined || !isIdentifier(receiver)) return undefined;
  if (!readsGlobal(receiver)) return undefined;
  const method = `${receiver.text}.${member.name}`;
  return CALL_PUBLICATIONS.has(method) ? method : undefined;
}

/** A fixed ignored call receiver leaves later source spreads in their original native positions. */
function publicationArguments(call: CallExpression): NativePublication | undefined {
  const direct = publicationMethod(call.expression);
  if (direct !== undefined) return { method: direct, given: call.arguments };
  const wrapper = calledMember(unwrapped(call.expression));
  const method = wrapper?.name === 'call' ? publicationMethod(wrapper.of) : undefined;
  const first = call.arguments[0];
  if (method !== undefined && first !== undefined && !isSpreadElement(first))
    return { method, given: call.arguments.slice(1) };
  const native = framedNativeArguments(call, CALL_PUBLICATIONS);
  if (native === undefined || native.constructed || native.args === undefined) return undefined;
  const selected = publicationMethod(nativeCallableSource(native.target).source);
  return selected === undefined ? undefined : { method: selected, given: native.args };
}

/** Native export-target calls publish source members or selected data descriptor values. */
function callExports(call: CallExpression): readonly CommonJSExport[] {
  const publication = publicationArguments(call);
  if (publication === undefined) return [];
  const { method, given } = publication;
  if (method === METHODS.reflectSet)
    return reflectSetPublications(call, given, (value) => exportedPath(value, true));
  return nativeArgumentAt(call, given, 0).flatMap((target) => {
    const path = exportedPath(target, true);
    if (path === undefined) return [];
    return method === METHODS.assign
      ? assignedExports(call, given, path)
      : descriptorExports(call, method, given, path);
  });
}

/** Only an extends expression can execute as a class's heritage. */
function eagerBases(node: ClassLikeDeclaration, visit: (node: Node) => void): void {
  const clauses = node.heritageClauses;
  if (clauses === undefined) return;
  for (const clause of clauses) {
    if (clause.token !== SyntaxKind.ExtendsKeyword) continue;
    for (const base of clause.types) {
      if (isExpressionWithTypeArguments(base)) visit(base.expression);
    }
  }
}

/** A member's computed name executes at definition, independently of its deferred body. */
function eagerName(node: Node): Node | undefined {
  if (
    isPropertyDeclaration(node) ||
    isMethodDeclaration(node) ||
    isGetAccessorDeclaration(node) ||
    isSetAccessorDeclaration(node)
  ) {
    return isComputedPropertyName(node.name) ? node.name.expression : undefined;
  }
  return undefined;
}

/** Decorator expressions run at definition, including those on legacy method parameters. */
function eagerDecorators(node: Node, visit: (node: Node) => void): void {
  node.forEachChild((child) => {
    if (isDecorator(child)) visit(child.expression);
    if (isParameterDeclaration(child) && child.modifiers !== undefined) {
      for (const modifier of child.modifiers) {
        if (isDecorator(modifier)) visit(modifier.expression);
      }
    }
  });
}

/** Class definition evaluates heritage, computed keys, static fields and blocks, but no methods. */
function eagerClassParts(node: ClassLikeDeclaration, visit: (node: Node) => void): void {
  eagerDecorators(node, visit);
  eagerBases(node, visit);
  for (const member of node.members) {
    eagerDecorators(member, visit);
    if (isClassStaticBlockDeclaration(member)) {
      visit(member.body);
      continue;
    }
    const name = eagerName(member);
    if (name !== undefined) visit(name);
    if (
      isPropertyDeclaration(member) &&
      member.initializer !== undefined &&
      member.modifiers?.some((modifier) => modifier.kind === SyntaxKind.StaticKeyword) === true
    ) {
      visit(member.initializer);
    }
  }
}

/** An unresolved argument position may be omitted or undefined; written defined values skip defaults. */
function mayUseDefault(call: CallExpression, index: number): boolean {
  const prefix = framedArgumentPrefix(call, call.arguments, index + 1);
  const argument = prefix.values[index];
  return (
    prefix.unknown || argument === undefined || !DEFINED_ARGUMENTS.has(unwrapped(argument).kind)
  );
}

/** A direct statement calls the binding or captures its current value without a deferred read. */
function readingStatement(read: Identifier): Statement | undefined {
  const wrapped = outermost(read);
  const caller = wrapped.parent;
  const value =
    isCallExpression(caller) && caller.expression === wrapped ? outermost(caller) : wrapped;
  const at = value.parent;
  if (isExpressionStatement(at)) return at;
  if (!isVariableDeclaration(at) || !isExpression(value) || at.initializer !== value)
    return undefined;
  const list = at.parent;
  const statement = list.parent;
  return isVariableDeclarationList(list) && isVariableStatement(statement) ? statement : undefined;
}

/** A single direct write in the declaration's own statement list selects its replacement. */
function declaredFunction(
  read: Identifier,
  fn: FunctionDeclaration,
): Expression | FunctionDeclaration | undefined {
  const assigned = assignedTo(fn);
  if (assigned.length === 0) return fn;
  const only = assigned.length === 1 ? assigned[0] : undefined;
  if (only === undefined || only.keys.length > 0) return undefined;
  const write = only.value.parent;
  if (
    !isBinaryExpression(write) ||
    write.operatorToken.kind !== SyntaxKind.EqualsToken ||
    write.right !== only.value
  )
    return undefined;
  const statement = write.parent;
  const after = readingStatement(read);
  if (
    !isExpressionStatement(statement) ||
    statement.expression !== write ||
    statement.parent !== fn.parent ||
    after?.parent !== statement.parent
  )
    return undefined;
  return statement.end <= after.pos ? only.value : fn;
}

/** Only a written local callee or a whole immutable alias supplies a startup function body. */
function localFunction(
  expression: Expression,
): ArrowFunction | FunctionDeclaration | FunctionExpression | undefined {
  const seen = new Set<Expression>();
  let at = unwrapped(expression);
  for (;;) {
    if (seen.has(at)) return undefined;
    seen.add(at);
    if (isArrowFunction(at) || isFunctionExpression(at)) return at;
    if (!isIdentifier(at)) return undefined;
    const own = visibleDeclarationAt(at, at.text)?.own;
    if (own !== undefined && isFunctionExpression(own)) return own;
    const selected =
      own !== undefined && isFunctionDeclaration(own) ? declaredFunction(at, own) : exportAlias(at);
    if (selected === undefined || isFunctionDeclaration(selected)) return selected;
    at = unwrapped(selected);
  }
}

/** Direct calls initialize parameters even for generators; only nongenerator bodies run at entry. */
function eagerCallParts(call: CallExpression, visit: (node: Node) => void): void {
  const fn = localFunction(call.expression);
  if (fn === undefined) return;
  const parameters = fn.parameters.entries();
  for (const [index, parameter] of parameters) {
    visit(parameter.name);
    if (parameter.initializer !== undefined && mayUseDefault(call, index))
      visit(parameter.initializer);
  }
  if (fn.body === undefined || (!isArrowFunction(fn) && fn.asteriskToken !== undefined)) return;
  // Keep possible publications from opaque branches that can run before a definite suspension.
  const eager = immediateBody(fn.body, 'possible');
  for (const root of eager) visit(root);
}

/** Identifier namespaces execute their bodies; ambient declarations and external modules do not. */
function runtimeNamespace(node: ModuleDeclaration): boolean {
  return (
    isIdentifier(node.name) &&
    !node.getSourceFile().isDeclarationFile &&
    node.modifiers?.some((modifier) => modifier.kind === SyntaxKind.DeclareKeyword) !== true
  );
}

/** Startup export assignments in one statement, excluding deferred functions and instance fields. */
export function commonJSExportsIn(statement: Statement): readonly CommonJSExport[] {
  const known = cached.get(statement);
  if (known !== undefined) return known;
  const found: CommonJSExport[] = [];
  const visited = new Set<Node>();
  const visit = (node: Node): void => {
    if (visited.has(node)) return;
    visited.add(node);
    if (
      isArrowFunction(node) ||
      isConstructorDeclaration(node) ||
      isFunctionDeclaration(node) ||
      isFunctionExpression(node) ||
      isGetAccessorDeclaration(node) ||
      isMethodDeclaration(node) ||
      isSetAccessorDeclaration(node)
    ) {
      return;
    }
    if (isModuleDeclaration(node)) {
      if (runtimeNamespace(node) && node.body !== undefined) visit(node.body);
      return;
    }
    if (isClassDeclaration(node) || isClassExpression(node)) {
      eagerClassParts(node, visit);
      return;
    }
    if (isBinaryExpression(node) && PUBLISHES_VALUE.has(node.operatorToken.kind)) {
      const path = exportedPath(node.left);
      if (path !== undefined) found.push({ value: node.right, path });
    }
    if (isCallExpression(node)) {
      found.push(...callExports(node));
      eagerCallParts(node, visit);
    }
    node.forEachChild(visit);
  };
  visit(statement);
  cached.set(statement, found);
  return found;
}
