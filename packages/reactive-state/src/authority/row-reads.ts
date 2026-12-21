import { type BoundRow, type FieldRef, isFieldRef, type Value } from '../program.ts';
import { type DatabaseDefinition, defaultOf, isRecordId } from '../server/schema.ts';
import type { Dependencies } from './dependencies.ts';
import { renderEvaluation, type Scope } from './evaluation.ts';
import type { StateOrigin } from './skeleton.ts';
import { isProxy } from './steps.ts';

/**
 * What a component's states read of the rows they bind (`db.<table>.where(…)`): each row once, for
 * all its states bind of it, in an evaluation of the render's own — so that the read is noted as
 * what the render depends on, as a query of the component's code is, and held to the call's time.
 * The component's own evaluation has settled by then: it answered what it binds, not what that holds.
 */

/** What each row holds of what the states bind, by the reference's id: nothing where none is. */
export type RowValues = ReadonlyMap<string, Readonly<Record<string, Value>> | undefined>;

/**
 * Whether `state`, a state as a component's program answered it, binds a field (`isFieldRef`): of a
 * Proxy never, which no reference `db` made is, and which the authority refuses as a start
 * (`sentStart`, `tree.ts`) — asked first, of the engine, so that none of its traps runs before.
 */
export function isBoundState(state: unknown): state is FieldRef {
  return !isProxy(state) && isFieldRef(state);
}

/** What `states`, a component's, bind of rows: each row by its id, with the fields it is asked. */
function rowsAsked(
  states: Readonly<Record<string, unknown>>,
): ReadonlyMap<string, { readonly row: BoundRow; readonly fields: readonly string[] }> {
  const asked = new Map<string, { readonly row: BoundRow; readonly fields: string[] }>();
  for (const state of Object.values(states)) {
    if (isBoundState(state) && state.row !== undefined) {
      const fields = asked.get(state.id)?.fields ?? [];
      if (!fields.includes(state.field)) fields.push(state.field);
      asked.set(state.id, { fields, row: state.row });
    }
  }
  return asked;
}

/** Reads what `states` bind of rows, noted in `track`, each read told to `queried`. */
export async function rowValues(
  scope: Scope,
  states: Readonly<Record<string, unknown>>,
  track: Dependencies,
  queried: () => void,
): Promise<RowValues> {
  const values = new Map<string, Readonly<Record<string, Value>> | undefined>();
  const asked = rowsAsked(states);
  if (asked.size > 0) {
    await scope.call.run(renderEvaluation(scope, track, queried), async () => {
      for (const [id, { fields, row }] of asked) {
        values.set(id, await row.read(fields));
      }
    });
  }
  return values;
}

/**
 * Where a state a field reference makes comes from: the column of a row it binds, one the database
 * declares, and what the row holds there, read with the rendering — the column's default where no
 * row is (`rows`). A reference of no row binds nothing the database declares.
 */
export function boundOrigin(
  tables: DatabaseDefinition['tables'],
  {
    component,
    key,
    rows,
  }: {
    readonly component: string;
    readonly key: string;
    readonly rows: RowValues;
  },
  state: FieldRef,
): StateOrigin {
  const { field, id, row, table: name } = state;
  const columns = tables.get(name)?.rows?.fields;
  const column =
    columns !== undefined && Object.hasOwn(columns, field) ? columns[field] : undefined;
  if (row === undefined || column === undefined || !isRecordId(id)) {
    throw new Error(
      `${component} binds \`${key}\` to ${name}/${id}.${field}, which the database does not declare.`,
    );
  }
  const value = rows.get(id)?.[field] ?? defaultOf(column.definition);
  return { field: { field, id, table: name, value } };
}
