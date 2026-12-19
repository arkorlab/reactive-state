import { reactiveDb } from '@arkorlab/reactive-state/db';

import * as schema from '@/schema';

/**
 * The application's Drizzle, what its components read with and its operations write with, and the
 * database the authority is given: `DATABASE_URL`'s server, or of none PGlite, in this process.
 */
export const { db, orm } = await reactiveDb(schema);
