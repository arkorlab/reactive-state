import { reactiveDb } from '@arkorlab/reactive-state/db';
import * as schema from '@/schema';

// The whole of the application's database: `orm` is its Drizzle, which components read with and
// operations write with; `db` is what the authority is given, of whose tables a state binds a row
// (`db.todos.where(…).title`). D1 deployed; on a machine of no D1, a SQLite file in D1's shape.
export const { db, orm } = await reactiveDb(schema);
