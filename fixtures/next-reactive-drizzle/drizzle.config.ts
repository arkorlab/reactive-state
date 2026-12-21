import { defineConfig } from 'drizzle-kit';

/** `pnpm db:generate` writes a migration of what changed in the schema; `pnpm dev` applies them. */
export default defineConfig({
  dialect: 'postgresql',
  out: './drizzle',
  schema: './src/schema.ts',
});
