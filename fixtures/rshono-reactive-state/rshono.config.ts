import { reactiveState } from '@arkorlab/reactive-state/rspack';
import { defineConfig } from '@rshono/core';

export default defineConfig({
  deploy: process.env['REACTIVE_TARGET'] === 'workers' ? 'cloudflare' : 'node',
  // `rshono dev` writes `.rshono`, and `rshono build` `dist`: each leaves out both, and compiles alike.
  rspack: reactiveState({ skip: ['.rshono', 'dist'] }),
});
