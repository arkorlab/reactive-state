import { defineConfig } from 'drizzle-kit';

// `drizzle-kit generate` writes a migration of what changed in the schema; the authority's process
// applies the migrations of `drizzle/`, then runs `src/seed.ts` once, before the authority starts.
export default defineConfig({
  dialect: 'sqlite',
  out: './drizzle',
  schema: './src/schema.ts',
});
