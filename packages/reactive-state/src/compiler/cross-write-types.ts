import type { Expression, Identifier, Node, SourceFile } from 'typescript/ast';

import type { DatabaseExport } from './database-handle.ts';

/** A name a module holds, which a function of another module writes between calls. */
export interface Written {
  /** The module that holds it. */
  readonly holder: string;
  /** Its name there: an export's, `default`, or `*` for the module's namespace. */
  readonly name: string;
  /** The module whose function writes it. */
  readonly writer: string;
  /** An unresolved factory may write the holder, but no concrete write was proved. */
  readonly possible?: true;
  /** A process-wide native input, rather than an application module's export. */
  readonly global?: string;
}

/** A module that holds what a write changes, its name there, and the keys the write reads off it. */
export interface Held extends Omit<Written, 'writer'> {
  /**
   * The keys the write reads off what the module holds by `name`, past the objects and the
   * namespaces they are taken through: `todos` of `db.todos.delete(id)`, of
   * `store.db.todos.delete(id)`; none of every name a namespace holds (`*`).
   */
  readonly path: readonly string[];
}

/** What `writtenAcross` reads a module by. */
export interface WriteReading {
  readonly parse: (file: string) => SourceFile;
  /** The module of the application's `specifier` names from `from`; none of another's. */
  readonly targetOf: (specifier: string, from: string) => string | undefined;
  /**
   * Whether `node`, a write of `target`, what `held` is, is a commit the authority tracks: a call of
   * a method of a table of the application's database.
   */
  readonly commits: (node: Node, target: Expression, held: Held) => boolean;
  /** The application's database, which a call may be handed without writing it: the authority tracks it. */
  readonly database?: DatabaseExport | undefined;
  /** Every module the application runs, among which the importers of an export are read. */
  readonly files?: readonly string[] | undefined;
  /**
   * Whether `node`, a call, is Drizzle's — a builder's, or one through the application's Drizzle of
   * the database (`isDrizzleCall`): it builds a query, and writes nothing it is handed.
   */
  readonly drizzle?: (node: Node) => boolean;
  /**
   * Whether `name`, of `file`'s top level, is what a builder of Drizzle's made (`isBuilt`): a
   * table, a column, an enum — no state a call writes.
   */
  readonly built?: (file: string, name: string) => boolean;
  /**
   * What `node`, a builder's of Drizzle's that keeps what it is handed, keeps of it, which a method
   * of what it answers writes into (`keepsHanded`): `chunks` of `new SQL(chunks)`, of
   * `sql.fromList(chunks)`; and the table whose own record of columns a call answers, where that
   * answer is held past where it is read (`lentBy`). Nothing of a node that keeps none.
   */
  readonly keeps?: (node: Node) => readonly Expression[] | undefined;
  /**
   * The name a module holds a builder's value of Drizzle's by that `node`, a call of a method of
   * it, may change (`changedReceiver`): `COUNTED` of `COUNTED.mapWith(decoder)`.
   */
  readonly changed?: (node: Node) => Identifier | undefined;
  /**
   * The values a builder made that `node`, such a call, may change, by the modules that hold them
   * and the names they hold them by (`changedHeld`): `COUNTED` of `fragments.ts` of
   * `counted().mapWith(decoder)`, whose `counted` a third module declares and answers it by. The
   * name the call reads is the function's; the value written is the module's that holds it.
   */
  readonly changedOf?: (node: Node) => readonly Held[];
}
