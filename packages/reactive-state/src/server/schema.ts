import type { Value } from '../program.ts';

/**
 * The application's database as the authority is given it (`followedDb`, `reactiveDb`): the tables
 * a follow of its Drizzle schema declares (`followDrizzle`, `followed-table.ts`), each read through
 * the store the follow brings. None of their records is the authority's: they are a database of the
 * application's own, which its SQL reads and writes, and the authority follows the change log of.
 * Of such a table, a state may bind one column of one row (`db.<table>.where(…)`), which its setter
 * writes through the application's own connection; the field declarations here (`text()`,
 * `integer()`, `boolean()`) say what each column a state binds may hold.
 */

/** The longest text a field may hold, in UTF-16 units, as `<input maxLength>` counts them. */
export const MAX_TEXT_LENGTH = 2000;

const NAME = /^[A-Za-z]\w{0,63}$/u;
const RECORD_ID = /^[\w-]{1,64}$/u;
/** Names no table may take: the authority's own resources (`session`). */
const RESERVED_TABLES: ReadonlySet<string> = new Set(['session']);

/** The type of a field's value, which a field carries in its type alone. */
declare const FIELD_VALUE: unique symbol;

interface TextDefinition {
  readonly type: 'text';
  readonly maxLength: number;
  readonly default: string;
}

interface BooleanDefinition {
  readonly type: 'boolean';
  readonly default: boolean;
}

interface IntegerDefinition {
  readonly type: 'integer';
  readonly min: number;
  readonly max: number;
  readonly default: number;
}

export type FieldDefinition = BooleanDefinition | IntegerDefinition | TextDefinition;

/** A field of a table: what it holds, with the type of its value for the application's code. */
export type Field<T extends Value> = FieldDefinition & { readonly [FIELD_VALUE]?: T };

type Fields = Readonly<Record<string, Field<Value>>>;

/** A column a state may bind of a table's rows (`TableRows`). */
export interface RowField {
  /** Its name in the table, which the schema may spell otherwise. */
  readonly column: string;
  /** What a write may put there: of a row's value, no read is held to it. */
  readonly definition: FieldDefinition;
  /** The only values the schema lets it hold, which `text({ enum })` holds PostgreSQL to none of. */
  readonly labels?: readonly string[] | undefined;
}

/**
 * How a state binds a row of a table of a Drizzle schema: by the condition `C` that names one, which
 * answers a reference `R` of each column a state may bind of it. The application's connection reads
 * and writes the row: no record of it is the authority's.
 */
export interface TableRows<C = never, R = unknown> {
  /** Each column a state may bind, by the name the schema gives it. */
  readonly fields: Readonly<Record<string, RowField>>;
  /** The references of the row `condition` names, of the table `name`; a fault of any other. */
  readonly where: (name: string, condition: C) => R;
}

export interface Table<F extends Fields = Fields> {
  readonly fields: F;
  /**
   * The store the table's changes are followed through, by its name: its records are a database of
   * the application's own (`followed-table.ts`).
   */
  readonly external?: string | undefined;
  /** How a state binds the table's rows: of a table of a Drizzle schema alone. */
  readonly rows?: TableRows | undefined;
}

type Tables = Readonly<Record<string, Table>>;

/** What the authority keeps a database as. */
export interface DatabaseDefinition {
  readonly tables: ReadonlyMap<string, Table>;
}

/** Where a database keeps its declaration, for the authority to read it from: no table's name. */
const DEFINITION: unique symbol = Symbol.for('arkorlab.reactive-state.database');

/** Any database a `database()` declared, as the authority is given one. */
export interface AnyDatabase {
  readonly [DEFINITION]: DatabaseDefinition;
}

function fail(message: string): never {
  throw new TypeError(`database(): ${message}`);
}

export function text(
  options: { readonly maxLength?: number | undefined; readonly default?: string | undefined } = {},
): Field<string> {
  // Left out alone, a default is the field's own: `null`, from JavaScript or through `any`, is
  // checked as the value it is, and refused.
  const { default: value = '', maxLength = MAX_TEXT_LENGTH } = options;
  if (!Number.isSafeInteger(maxLength) || maxLength < 0 || maxLength > MAX_TEXT_LENGTH) {
    fail(`a text field's maxLength is a whole number up to ${String(MAX_TEXT_LENGTH)}`);
  }
  const definition: TextDefinition = { default: value, maxLength, type: 'text' };
  if (checkValue(definition, value) !== undefined) {
    fail("a text field's default is text it may hold");
  }
  return Object.freeze(definition);
}

export function boolean(options: { readonly default?: boolean | undefined } = {}): Field<boolean> {
  const { default: value = false } = options;
  const definition: BooleanDefinition = { default: value, type: 'boolean' };
  // As the others check theirs: a caller in JavaScript, or through `any`, may give another value.
  if (checkValue(definition, definition.default) !== undefined) {
    fail("a boolean field's default is a boolean");
  }
  return Object.freeze(definition);
}

export function integer(
  options: {
    readonly min?: number | undefined;
    readonly max?: number | undefined;
    readonly default?: number | undefined;
  } = {},
): Field<number> {
  const { max = Number.MAX_SAFE_INTEGER, min = Number.MIN_SAFE_INTEGER } = options;
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min > max) {
    fail("an integer field's min and max are safe integers, min no more than max");
  }
  const { default: value = Math.min(Math.max(0, min), max) } = options;
  const definition: IntegerDefinition = { default: value, max, min, type: 'integer' };
  if (checkValue(definition, value) !== undefined) {
    fail("an integer field's default is an integer it may hold");
  }
  return Object.freeze(definition);
}

/**
 * Why `value` cannot be what the field holds, or nothing when it can: text within the field's
 * length that is well formed (a lone surrogate would not come back from SQLite as it went in), a
 * boolean, or a safe integer within the field's range.
 */
export function checkValue(definition: FieldDefinition, value: unknown): string | undefined {
  switch (definition.type) {
    case 'text': {
      if (typeof value !== 'string') {
        return 'The value is not text.';
      }
      if (value.length > definition.maxLength) {
        return `The text is longer than ${String(definition.maxLength)}.`;
      }
      return value.isWellFormed() ? undefined : 'The text is not well formed.';
    }
    case 'boolean': {
      return typeof value === 'boolean' ? undefined : 'The value is not a boolean.';
    }
    case 'integer': {
      if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        return 'The value is not an integer.';
      }
      return value < definition.min || value > definition.max
        ? `The value is not between ${String(definition.min)} and ${String(definition.max)}.`
        : undefined;
    }
  }
}

/** What a field holds where its row holds nothing: its default. */
export function defaultOf(definition: FieldDefinition): Value {
  return definition.default;
}

/** Whether `name` is one a field may have, which a binding carries: `NAME`. */
export function isFieldName(name: string): boolean {
  return NAME.test(name);
}

/** Whether `id` is one a record may have: 1 to 64 letters, digits, `_` or `-`. */
export function isRecordId(id: unknown): id is string {
  return typeof id === 'string' && RECORD_ID.test(id);
}

/** A table as the application's modules use it, inside the authority: the row a condition names. */
function handle(name: string, definition: Table): Readonly<Record<string, unknown>> {
  const where = (condition: unknown): unknown => {
    if (definition.rows === undefined) {
      throw new TypeError(
        `db.${name}.where: a condition names a row of a table of a Drizzle schema, which ${name} is not`,
      );
    }
    return definition.rows.where(name, condition as never);
  };
  return Object.freeze({ where });
}

/**
 * The database of the tables a follow declares (`followedDb`, `hostedDb`), each as the follow made
 * it: what it answers is read inside the authority alone, while it evaluates the application's
 * code. The authority is given the database itself, and reads the declaration from it.
 */
export function database(tables: Tables): AnyDatabase {
  const definitions = new Map<string, Table>();
  const handles: Record<string, unknown> = {};
  for (const [name, definition] of Object.entries(tables)) {
    if (!NAME.test(name) || RESERVED_TABLES.has(name)) {
      fail(
        `\`${name}\` is not a table's name: a letter, then letters, digits or _, and not \`session\``,
      );
    }
    definitions.set(name, definition);
    handles[name] = handle(name, definition);
  }
  const declared: DatabaseDefinition = { tables: definitions };
  Object.defineProperty(handles, DEFINITION, { value: declared });
  return Object.freeze(handles) as unknown as AnyDatabase;
}

/** What the authority keeps the database of an application of none as (no `@/db`): no table. */
const NO_TABLES: DatabaseDefinition = Object.freeze({ tables: new Map<string, Table>() });

/**
 * What a `database()` declared, as the authority keeps it — of an application of no database, no
 * table; anything else is refused.
 */
export function definitionOf(declaration: AnyDatabase | undefined): DatabaseDefinition {
  if (declaration === undefined) return NO_TABLES;
  const declared = (declaration as Partial<AnyDatabase> | null)?.[DEFINITION];
  if (declared === undefined) {
    throw new TypeError(
      "The authority is given the application's database of its follows (`followedDb`, `reactiveDb`), or none.",
    );
  }
  return declared;
}
