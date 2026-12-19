import { defineConfig } from 'drizzle-kit';

/**
 * `pnpm db:generate` writes a migration of what changed in the schema. The authority's process
 * applies the migrations of `drizzle/`, then runs `reactive/seed.ts` once, before the authority
 * starts; of a deployed D1, a release applies them, and the first records are the deploy's own.
 */
export default defineConfig({
  dialect: 'sqlite',
  out: './drizzle',
  schema: './schema.ts',
});
