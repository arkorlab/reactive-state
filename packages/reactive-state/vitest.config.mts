import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

/** The application a compiled component's `@/` imports name in the suites (`tsconfig.json`). */
const APPLICATION = fileURLToPath(new URL('test/support/todo-app/', import.meta.url));
const PROJECT_TODO = fileURLToPath(
  new URL('../../fixtures/next-project-todo/src/', import.meta.url),
);

/** Node by default; the React binding's tests opt into jsdom with a docblock. */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      // The generated workspace and list rows use the fixture's controls, domain and navigation.
      {
        find: /^@\/(controls\/(?:disclosure|todo-panels|workspace-controls)|domain\/(?:estimate|todo-filter|todo-panels)|navigation)$/u,
        replacement: `${PROJECT_TODO}$1`,
      },
      { find: /^@\//u, replacement: APPLICATION },
    ],
  },
  test: {
    name: 'reactive-state',
    environment: 'node',
    include: ['test/**/*.test.{ts,tsx}'],
    // The Durable Object's suites run inside workerd (`vitest.workers.config.mts`).
    exclude: ['test/cloudflare/**'],
    // A compile suite builds and judges a whole application in each test. That takes 3 to 5 s
    // with one worker on a 16-core machine, and longer on a CI runner of 4 vCPUs, past Vitest's
    // 5 s default.
    hookTimeout: 30_000,
    testTimeout: 30_000,
  },
});
