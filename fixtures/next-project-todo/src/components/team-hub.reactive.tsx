import { requireUser } from '@/auth';
import { requireProjectAccess } from '@/permissions';
import HubContents from '@/components/hub-contents.reactive';

export default async function TeamHub({ projectId }: { projectId: string }) {
  const user = await requireUser();
  await requireProjectAccess(user, projectId);
  return <HubContents projectId={projectId} />;
}
