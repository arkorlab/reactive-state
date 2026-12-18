import type { RouteMiddleware } from '@arkorlab/reactive-state/server';
import { requireUser } from '@/auth';

export default (async (_context, next) => {
  await requireUser();
  const response = await next();
  response.headers.append('X-V5-Middleware', 'teams');
  return response;
}) satisfies RouteMiddleware;
