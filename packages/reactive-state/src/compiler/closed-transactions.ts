import {
  type ArrowFunction,
  type FunctionExpression,
  type Identifier,
  isArrowFunction,
  isCallExpression,
  isFunctionExpression,
  isIdentifier,
  isParameterDeclaration,
  isPropertyAccessExpression,
  type Node,
  type ParameterDeclaration,
  type SourceFile,
} from 'typescript/ast';

import { declarationOf } from './closed-kept-names.ts';
import { readsTopLevel } from './database-handle.ts';
import { type ClientNames, isDrizzleCall } from './drizzle-values.ts';
import { firstIn } from './first-runs.ts';
import { insideOf, isTarget, useOf } from './uses.ts';

/**
 * The formals that hold the application's Drizzle of the database, as the closed rule of what a
 * module keeps between calls reads a call through one (`Parts.isDrizzle`, `isDrizzleCall`): the
 * first formal of a function written as what a client's `transaction` is handed first, `tx` of
 * `orm.transaction(async (tx) => …)`, of a client a name the module holds the application's Drizzle
 * by (`clientsOf`), or such a formal in turn, `inner` of `tx.transaction(async (inner) => …)`.
 * Drizzle hands that function the transaction's own client, whose calls read what they are handed
 * as the client's do, and whose `delete`, `insert` and `update` are the database's writes. None of
 * another formal, nor of one of a default, a pattern or a rest, nor of one the function gives
 * another value; none of a function no `transaction` is handed where it is written — a helper a call
 * hands the client, `drop(orm, todos, id)`, or a function handed by its name: the rule follows no
 * call.
 */

/** A function a `transaction` may be handed where it is written. */
type Handed = ArrowFunction | FunctionExpression;

/** Of each formal, whether its function gives it another value, read once. */
const GIVEN = new WeakMap<ParameterDeclaration, boolean>();

/** The formals of `fn` a call's actuals take: none of `this`. */
function formalsOf(fn: Handed): readonly ParameterDeclaration[] {
  return fn.parameters.filter((each) => !isIdentifier(each.name) || each.name.text !== 'this');
}

/** Whether the function of `formal`, declared by `declared`, gives it another value anywhere. */
function isGivenAnother(formal: ParameterDeclaration, declared: Identifier, fn: Handed): boolean {
  let given = GIVEN.get(formal);
  if (given === undefined) {
    const assigns = (node: Node): boolean => {
      return (
        isIdentifier(node) &&
        node.text === declared.text &&
        isTarget(node) &&
        declarationOf(node)?.declared === declared
      );
    };
    given =
      firstIn(
        [fn.body],
        (node) => (assigns(node) ? true : undefined),
        () => false,
      ) === true;
    GIVEN.set(formal, given);
  }
  return given;
}

/**
 * The name the call `fn` is handed first to is a `transaction` of, where it is one:
 * `orm` of `orm.transaction(async (tx) => …)`.
 */
function transactionOf(fn: Handed): Identifier | undefined {
  const { parent: call } = useOf(fn);
  const [first] = isCallExpression(call) ? call.arguments : [];
  if (first === undefined || !isCallExpression(call) || insideOf(first) !== fn) {
    return undefined;
  }
  const callee = insideOf(call.expression);
  if (!isPropertyAccessExpression(callee) || callee.name.text !== 'transaction') {
    return undefined;
  }
  const receiver = insideOf(callee.expression);
  return isIdentifier(receiver) ? receiver : undefined;
}

/**
 * The names each file holds the application's Drizzle by, as `clientsOf` says them, and the formals
 * that hold a transaction's client (see above).
 */
function transactionClients(
  clientsOf: (sourceFile: SourceFile) => ReadonlySet<string>,
): ClientNames {
  const holds = (name: Identifier): boolean => {
    const declared = declarationOf(name)?.declared;
    const formal = declared?.parent;
    if (
      declared === undefined ||
      formal === undefined ||
      !isParameterDeclaration(formal) ||
      formal.name !== declared ||
      formal.initializer !== undefined ||
      formal.dotDotDotToken !== undefined
    ) {
      return false;
    }
    const fn = formal.parent;
    if ((!isArrowFunction(fn) && !isFunctionExpression(fn)) || formalsOf(fn)[0] !== formal) {
      return false;
    }
    const client = transactionOf(fn);
    if (client === undefined || isGivenAnother(formal, declared, fn)) {
      return false;
    }
    return readsTopLevel(client)
      ? clientsOf(client.getSourceFile()).has(client.text)
      : holds(client);
  };
  return { clientsOf, formals: { holds } };
}

/**
 * Whether `node`, a call or a tag, is Drizzle's (`isDrizzleCall`), of the names `clientsOf` says
 * each file holds the application's Drizzle by, and of the formals that hold a transaction's client.
 */
export function isClientsCall(
  node: Node,
  clientsOf: (sourceFile: SourceFile) => ReadonlySet<string>,
): boolean {
  return isDrizzleCall(node, transactionClients(clientsOf));
}
