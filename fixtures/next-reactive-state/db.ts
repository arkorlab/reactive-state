import { reactiveDb } from '@arkorlab/reactive-state/db';

import * as schema from '@/schema';

/**
 * The application's database, as its components read it (`@/db`), the whole of it: `orm` is its
 * Drizzle, which a component reads with as the authority evaluates it; `db` is what the authority
 * is given, of whose tables a state binds a row (`db.counters.where(…).count`). Of this schema of
 * SQLite's tables: D1 deployed, and on a machine of no D1 a SQLite file in D1's shape. The
 * authority follows the tables' change log, and reads them inside itself alone; neither the
 * application's server nor the browser reads them.
 */
export const { db, orm } = await reactiveDb(schema);
