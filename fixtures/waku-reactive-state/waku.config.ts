import { reactiveState } from '@arkorlab/reactive-state/vite';
import { defineConfig } from 'waku/config';

// Waku reads this file in Vite's module runner, and hands Vite its plugins: the package's compiles
// `src` of no App Router, and Vite resolves the `@/*` alias as the compile does.
export default defineConfig({
  vite: {
    plugins: [reactiveState({ app: false })],
    resolve: { tsconfigPaths: true },
  },
});
