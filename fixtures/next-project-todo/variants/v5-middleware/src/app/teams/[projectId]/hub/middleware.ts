import type { RouteMiddleware } from '@arkorlab/reactive-state/server';
import { requireUser } from '@/auth';
import { requireProjectAccess } from '@/permissions';

export default (async ({ params }, next) => {
  const user = await requireUser();
  await requireProjectAccess(user, params.projectId);
  const response = await next();
  response.headers.append('X-V5-Middleware', 'team');
  return response;
}) satisfies RouteMiddleware<{ projectId: string }>;
