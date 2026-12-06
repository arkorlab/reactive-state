import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isEmptyStatement,
  isExpressionStatement,
  isFunctionDeclaration,
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isPropertyDeclaration,
  isShorthandPropertyAssignment,
  isVariableStatement,
  type Statement,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { type Constructible, constructorOf } from './instance-fields.ts';
import { memberName } from './write-declarations.ts';
import { isStatic } from './write-handed-classes.ts';
import { isUsing } from './write-handed-syntax.ts';
import { definesOwnData, nativeMemberDefinitions } from './write-members.ts';

interface OwnDefinitions {
  readonly permanent: ReadonlySet<string>;
  readonly final: ReadonlySet<string>;
}

interface RecordedDefinitions {
  readonly permanent: Set<string>;
  readonly final: Set<string>;
}

const DEFINITIONS = new WeakMap<Constructible, OwnDefinitions>();

/** Definite native own data definitions on a successful straight-line constructor path. */
export function constructorDefinitions(owner: Constructible): OwnDefinitions {
  const known = DEFINITIONS.get(owner);
  if (known !== undefined) return known;
  const recorded = collectDefinitions(owner);
  DEFINITIONS.set(owner, recorded);
  return recorded;
}

function collectDefinitions(owner: Constructible): OwnDefinitions {
  const ctor = constructorOf(owner);
  const statements = ctor?.body?.statements ?? [];
  const recorded: RecordedDefinitions = { permanent: new Set(), final: new Set() };
  const last = statements.at(-1);
  for (const [index, statement] of statements.entries()) {
    if (!isExpressionStatement(statement)) {
      if (continuesNormally(statement)) continue;
      break;
    }
    const expression = unwrapped(statement.expression);
    if (!isCallExpression(expression) || !guaranteedDefinition(expression)) continue;
    recordDefinitions(recorded, expression, index === 0 && freshAtEntry(owner), statement === last);
  }
  return recorded;
}

function recordDefinitions(
  recorded: RecordedDefinitions,
  call: CallExpression,
  fresh: boolean,
  last: boolean,
): void {
  for (const [key, descriptor] of receiverDefinitions(call)) {
    if (last) recorded.final.add(key);
    if (locksProperty(descriptor, fresh)) recorded.permanent.add(key);
  }
}

/** Declarations cannot return early. A resource disposer can run after the final definition. */
function continuesNormally(statement: Statement): boolean {
  return (
    isFunctionDeclaration(statement) ||
    isEmptyStatement(statement) ||
    (isVariableStatement(statement) && !isUsing(statement.declarationList))
  );
}

/** Only the final own descriptor for each key is used by a plural definition. */
function receiverDefinitions(call: CallExpression): ReadonlyMap<string, Expression> {
  const values = new Map<string, Expression>();
  for (const { receiver, key, descriptor } of nativeMemberDefinitions(call)) {
    if (key !== undefined && unwrapped(receiver).kind === SyntaxKind.ThisKeyword)
      values.set(key, descriptor);
  }
  return values;
}

/** Object definitions throw on failure. Reflect definitions may instead return false. */
function guaranteedDefinition(call: CallExpression): boolean {
  const native = globalPathOf(unwrapped(call.expression))?.join('.');
  return (
    (native === 'Object.defineProperty' || native === 'Object.defineProperties') &&
    definesOwnData(call)
  );
}

/** Absent configurable only defaults to false when the definition creates a property. */
function locksProperty(descriptor: Expression, fresh: boolean): boolean {
  const data = unwrapped(descriptor);
  if (!isObjectLiteralExpression(data)) return false;
  for (const property of data.properties.toReversed()) {
    if (!isPropertyAssignment(property) && !isShorthandPropertyAssignment(property)) continue;
    if (memberName(property.name) !== 'configurable') continue;
    return (
      isPropertyAssignment(property) &&
      unwrapped(property.initializer).kind === SyntaxKind.FalseKeyword
    );
  }
  return fresh;
}

function freshAtEntry(owner: Constructible): boolean {
  if (
    (isClassDeclaration(owner) || isClassExpression(owner)) &&
    (owner.heritageClauses !== undefined ||
      owner.members.some((member) => isPropertyDeclaration(member) && !isStatic(member)))
  )
    return false;
  return (
    constructorOf(owner)?.parameters.every((parameter) => {
      return (
        isIdentifier(parameter.name) &&
        parameter.initializer === undefined &&
        parameter.modifiers === undefined
      );
    }) === true
  );
}
