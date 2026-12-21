/** Which statements and return properties a hook needs when clients read only its local state and setter. */

import {
  type Expression,
  type ImportDeclaration,
  type ObjectLiteralElementLike,
  type VariableStatement,
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isReturnStatement,
  isShorthandPropertyAssignment,
  isStringLiteral,
  isTypeReferenceNode,
  isUnionTypeNode,
  isVariableStatement,
  type Node,
  type ReturnStatement,
  type SourceFile,
  SyntaxKind,
  type TypeNode,
} from 'typescript/ast';

import type { HookDefinition } from './hooks.ts';
import { INTRINSIC } from './imports.ts';
import { typeOnlyDependency } from './module-dependencies.ts';
import {
  plainHookParameter,
  plainHookSource,
  totalHookExpression,
  totalHookHelper,
} from './projected-hook-expression.ts';
import { propertyName } from './splice.ts';
import { isConstant, type StateDeclaration } from './statements.ts';

type HelperSource = (specifier: string, file: string) => SourceFile | undefined;

export interface ProjectedHookBody {
  /** Authored nodes left in the private hook that can reference imports. */
  readonly importRoots: readonly Node[];
  readonly omitted: ReadonlySet<Node>;
  readonly omittedImports: ReadonlySet<ImportDeclaration>;
  readonly returned: ReturnStatement;
  readonly result: string;
}

/** The remaining annotations can name only primitives and imports the private module still has. */
function retainedType(type: TypeNode, imports: ReadonlySet<string>): boolean {
  if (isUnionTypeNode(type)) return type.types.every((item) => retainedType(item, imports));
  if (isTypeReferenceNode(type))
    return (
      isIdentifier(type.typeName) &&
      imports.has(type.typeName.text) &&
      type.typeArguments === undefined
    );
  return (
    type.kind === SyntaxKind.BooleanKeyword ||
    type.kind === SyntaxKind.NumberKeyword ||
    type.kind === SyntaxKind.StringKeyword
  );
}

/** The original module keeps its runtime imports in source order. Its private copy needs only types. */
interface HookImports {
  readonly helpers: Set<string>;
  readonly types: Set<string>;
  readonly omittedImports: Set<ImportDeclaration>;
}
function hookImports(hook: HookDefinition, sourceOf: HelperSource): HookImports | undefined {
  const helpers = new Set<string>();
  const types = new Set<string>();
  const omittedImports = new Set<ImportDeclaration>();
  for (const imported of hook.module.modules) {
    if (typeOnlyDependency(imported.declaration)) {
      for (const binding of imported.bindings) types.add(binding.name.text);
      continue;
    }
    const [binding] = imported.bindings;
    if (
      imported.bindings.length !== 1 ||
      binding?.form !== 'named' ||
      binding.typeOnly ||
      imported.target.kind !== 'shared' ||
      imported.target.file === undefined ||
      imported.target.unsettled !== undefined
    )
      return undefined;
    const named = hook.names.get(binding.name.text);
    if (named?.kind !== 'import' || named.binding !== binding) return undefined;
    const source = sourceOf(imported.specifier, imported.target.file);
    if (source === undefined || !totalHookHelper(source, binding.exported)) return undefined;
    helpers.add(binding.name.text);
    omittedImports.add(imported.declaration);
  }
  return { helpers, types, omittedImports };
}

interface Bindings {
  readonly bound: Set<string>;
  readonly origins: Map<string, string>;
  readonly total: (value: Expression) => boolean;
}

/** Only initialized local names are readable. An annotation may change the type a retained alias exposes. */
function trackConstants(statement: VariableStatement, names: Bindings): boolean {
  if (!isConstant(statement)) return false;
  for (const local of statement.declarationList.declarations) {
    const value = local.initializer;
    if (value === undefined || !isIdentifier(local.name) || !names.total(value)) return false;
    const origin =
      local.type === undefined && isIdentifier(value) ? names.origins.get(value.text) : undefined;
    if (origin !== undefined) names.origins.set(local.name.text, origin);
    names.bound.add(local.name.text);
  }
  return true;
}

function plainProperty(
  property: ObjectLiteralElementLike,
): { key: string; value: Expression } | undefined {
  if (
    isShorthandPropertyAssignment(property) &&
    isIdentifier(property.name) &&
    property.objectAssignmentInitializer === undefined
  )
    return { key: property.name.text, value: property.name };
  if (
    !isPropertyAssignment(property) ||
    (!isIdentifier(property.name) && !isStringLiteral(property.name))
  )
    return undefined;
  return { key: property.name.text, value: property.initializer };
}

/** The returned properties the caller reads, in source order, including renamed state bindings. */
function selectedResult(
  expression: Expression,
  retained: ReadonlySet<string>,
  names: Bindings,
): string | undefined {
  if (!isObjectLiteralExpression(expression) || expression.properties.length <= retained.size)
    return undefined;
  const properties: string[] = [];
  const keys = new Set<string>();
  const values = new Set<string>();
  for (const property of expression.properties) {
    const entry = plainProperty(property);
    if (entry === undefined) return undefined;
    const { key, value } = entry;
    if (key === '__proto__' || keys.has(key) || !names.total(value)) return undefined;
    keys.add(key);
    if (!retained.has(key)) continue;
    const origin = isIdentifier(value) ? names.origins.get(value.text) : undefined;
    if (origin === undefined) return undefined;
    values.add(origin);
    properties.push(key === origin ? origin : `${propertyName(key)}: ${origin}`);
  }
  return values.size === 2 ? `return { ${properties.join(', ')} };` : undefined;
}

/** The one state is fed its local descriptor at the original call and destructured inside the hook. */
function localState(hook: HookDefinition, parameter: string): StateDeclaration | undefined {
  const [state] = hook.states;
  if (
    hook.states.length !== 1 ||
    state?.kind !== 'state' ||
    state.setter === undefined ||
    hook.module.intrinsic?.text !== INTRINSIC ||
    !isIdentifier(state.call.expression) ||
    state.call.expression.text !== INTRINSIC ||
    !isIdentifier(state.input) ||
    state.input.text !== parameter ||
    hook.fed.get(state.value.text)?.persistent !== false
  )
    return undefined;
  return state;
}

function unchangedTypes(
  hook: HookDefinition,
  state: StateDeclaration,
  types: ReadonlySet<string>,
): boolean {
  const type = hook.declaration.parameters[0]?.type;
  return (
    type !== undefined &&
    retainedType(type, types) &&
    state.statement.declarationList.declarations[0]?.type === undefined &&
    state.call.typeArguments?.some((arg) => !retainedType(arg, types)) !== true
  );
}

function plainHookModule(hook: HookDefinition): boolean {
  const { module, declaration } = hook;
  return (
    declaration.type === undefined &&
    module.statements.length === 1 &&
    module.statements[0] === declaration &&
    plainHookSource(module.sourceFile)
  );
}

/** The private body of a hook whose parameter supplies its local state and whose omitted expressions are unobservable. */
export function projectedHookBody(
  hook: HookDefinition,
  retained: ReadonlySet<string>,
  sourceOf: HelperSource,
): ProjectedHookBody | undefined {
  const { declaration } = hook;
  const body = declaration.body?.statements;
  const returned = body?.at(-1);
  const parameter = plainHookParameter(declaration);
  if (
    parameter === undefined ||
    body === undefined ||
    returned === undefined ||
    retained.size !== 2 ||
    !isReturnStatement(returned) ||
    returned.expression === undefined ||
    !plainHookModule(hook)
  )
    return undefined;
  const state = localState(hook, parameter);
  if (state?.setter === undefined) return undefined;
  const imports = hookImports(hook, sourceOf);
  if (imports === undefined || !unchangedTypes(hook, state, imports.types)) return undefined;
  const bound = new Set([parameter]);
  const names: Bindings = {
    bound,
    origins: new Map(),
    total: (value) => totalHookExpression(value, bound, imports.helpers),
  };
  const omitted = new Set<Node>();
  const beforeReturn = body.slice(0, -1);
  for (const statement of beforeReturn) {
    if (statement === state.statement) {
      for (const name of [state.value.text, state.setter.text]) {
        names.origins.set(name, name);
        bound.add(name);
      }
      continue;
    }
    if (!isVariableStatement(statement) || !trackConstants(statement, names)) return undefined;
    omitted.add(statement);
  }
  const result = selectedResult(returned.expression, retained, names);
  if (result === undefined) return undefined;
  return {
    importRoots: [...declaration.parameters, state.statement],
    omitted,
    omittedImports: imports.omittedImports,
    returned,
    result,
  };
}
