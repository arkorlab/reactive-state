import type { TableRead } from '../server/context.ts';
import type { DatabaseDefinition, Table } from '../server/schema.ts';
import type { Dependencies } from './dependencies.ts';
import type { Where } from './query.ts';

/**
 * The declared tables, each a follow's: the application's SQL reads their records
 * (`readTablesIn`), and the authority's own database holds none of them.
 */
export class Tables {
  readonly #definition: DatabaseDefinition;

  constructor(definition: DatabaseDefinition) {
    this.#definition = definition;
  }

  /** The declared table `name`; a fault for a table of another database than the authority's. */
  table(name: string): Table {
    const table = this.#definition.tables.get(name);
    if (table === undefined) {
      throw new Error(
        `${name} is no table of the database the authority was given: the application reads one database, and gives the authority that one.`,
      );
    }
    return table;
  }
}

/** Of what tables an evaluation's reads are, and where they are noted, if anywhere. */
export interface Reader {
  readonly tables: Tables;
  /** What a render depends on; nothing for a write's reads, which nothing renders again. */
  readonly track: Dependencies | undefined;
}

/**
 * What `read` names of its table's records, as a query of them: each field it names, a text field
 * of the table's declaration, of the text it gives. Where it names any other — a field the table
 * declares not, or of another kind — the table whole, which every change of it renders again.
 */
function whereOf(declared: Table, read: TableRead): Where {
  const where: Record<string, string> = {};
  for (const [field, value] of Object.entries(read.where)) {
    const definition = Object.hasOwn(declared.fields, field) ? declared.fields[field] : undefined;
    if (typeof value !== 'string' || definition?.type !== 'text') {
      return {};
    }
    where[field] = value;
  }
  return where;
}

/**
 * What a render read of the application's tables by SQL of its own: of each table, the records its
 * read names, so that a change its store's log tells of one of them — or of any, where it names
 * none — renders it again.
 */
export function readTablesIn(reader: Reader, reads: readonly TableRead[]): void {
  // Every table of the reads is the database's, before any read is noted.
  const wheres = Array.from(reads, (read): readonly [string, Where] => {
    const declared = reader.tables.table(read.table);
    return [read.table, whereOf(declared, read)];
  });
  for (const [table, where] of wheres) {
    reader.track?.query(table, where);
  }
}
