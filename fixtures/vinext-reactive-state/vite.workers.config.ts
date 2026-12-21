import { reactiveState } from '@arkorlab/reactive-state/vite';
import { cloudflare } from '@cloudflare/vite-plugin';
import vinext from 'vinext';
import { defineConfig } from 'vite';

export default defineConfig({
  build: { minify: false, outDir: 'dist-workers' },
  plugins: [
    reactiveState(),
    vinext({ react: { compiler: true } }),
    cloudflare({
      configPath: './wrangler.workers.jsonc',
      viteEnvironment: { name: 'rsc', childEnvironments: ['ssr'] },
    }),
  ],
});
