import { requireUser } from '@/auth';
import { requireProjectAccess } from '@/permissions';
import HubContents from '@/components/hub-contents.reactive';

export default async function TeamHub({ projectId }: { projectId: string }) {
  const user = await requireUser();
  await requireProjectAccess(user, projectId);
  return (
    <div data-testid="viewer-parent">
      <p data-testid="viewer-name">{user.id} として閲覧中</p>
      <HubContents projectId={projectId} />
    </div>
  );
}
