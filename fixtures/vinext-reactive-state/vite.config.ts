import { reactiveState } from '@arkorlab/reactive-state/vite';
import vinext from 'vinext';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [reactiveState(), vinext({ react: { compiler: true } })],
});
