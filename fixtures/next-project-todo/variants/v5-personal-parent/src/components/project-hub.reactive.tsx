import { currentUser } from '@arkorlab/reactive-state/server';
import { requirePublishedProject } from '@/publication';
import HubContents from '@/components/hub-contents.reactive';

export default async function ProjectHub({ projectId }: { projectId: string }) {
  await requirePublishedProject(projectId);
  const viewer = await currentUser();
  return (
    <div data-testid="viewer-parent">
      <p data-testid="viewer-name">{viewer === null ? '公開閲覧中' : `${viewer.id} として閲覧中`}</p>
      <HubContents projectId={projectId} />
    </div>
  );
}
