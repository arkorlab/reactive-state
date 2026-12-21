import { defineRoutes } from '@rshono/core';

export const routes = defineRoutes({
  routes: [{ path: '/', component: () => import('./pages/home') }],
});
