import { reactiveDb } from '@arkorlab/reactive-state/db';

import * as schema from '@/schema';

/**
 * The application's Drizzle, what its components read with and its operations write with, and the
 * database the authority is given: of this schema of SQLite's tables, D1's, which a SQLite file in
 * `.data/` stands in for on a machine of no D1.
 */
export const { db, orm } = await reactiveDb(schema);
