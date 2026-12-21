/** The fields of one configured database row that supply a component's state inputs. */
import { isCallExpression, isIdentifier, isVariableStatement } from 'typescript/ast';

import { isFieldName } from '../server/schema.ts';
import type { Component } from './analyze.ts';
import type { DatabaseExport } from './database-handle.ts';
import { configuredHandle, plainDot } from './field-constant-placement.ts';
import { canBindField } from './server-inputs.ts';
import type { Sides } from './sides.ts';
import { isConstant } from './statements.ts';

/** The final authority declaration names one row obtained from the configured handle. */
function fieldRow(component: Component, database: DatabaseExport): string | undefined {
  const last = component.server.at(-1);
  if (last === undefined || !isVariableStatement(last) || !isConstant(last)) return undefined;
  const [row, ...others] = last.declarationList.declarations;
  if (row === undefined || others.length > 0 || !isIdentifier(row.name)) return undefined;
  const call = row.initializer;
  if (
    call === undefined ||
    !isCallExpression(call) ||
    call.arguments.length !== 1 ||
    call.questionDotToken !== undefined ||
    !plainDot(call.expression) ||
    call.expression.name.text !== 'where'
  )
    return undefined;
  const table = call.expression.expression;
  return plainDot(table) && configuredHandle(component, database, table.expression)
    ? row.name.text
    : undefined;
}

/** Map each state key to the row property used in its FieldRef. */
export function rowFieldInputs(
  component: Component,
  sides: Sides,
  database: DatabaseExport | undefined,
): ReadonlyMap<string, string> | undefined {
  if (
    database === undefined ||
    component.states.length === 0 ||
    component.states.length !== sides.evaluated.length
  )
    return undefined;
  const row = fieldRow(component, database);
  if (row === undefined) return undefined;
  const columns = new Map<string, string>();
  for (const [index, state] of component.states.entries()) {
    const origin = sides.evaluated[index];
    if (
      state.kind !== 'state' ||
      origin?.state !== state ||
      !canBindField(origin) ||
      !plainDot(state.input) ||
      !isIdentifier(state.input.expression) ||
      state.input.expression.text !== row
    )
      return undefined;
    const field = state.input.name.text;
    if (field === 'id' || !isFieldName(field)) return undefined;
    columns.set(origin.key, field);
  }
  return columns;
}

/** Page subscriptions use the row field, so different state declarations can still update together. */
export function independentColumns(
  columns: ReadonlyMap<string, string> | undefined,
  groups: readonly ReadonlySet<string>[],
): boolean {
  if (columns === undefined) return false;
  const owners = new Map<string, ReadonlySet<string>>();
  for (const group of groups) {
    for (const key of group) {
      const field = columns.get(key);
      if (field === undefined || Object.hasOwn(Object.prototype, field)) return false;
      const owner = owners.get(field);
      if (owner !== undefined && owner !== group) return false;
      owners.set(field, group);
    }
  }
  return true;
}
