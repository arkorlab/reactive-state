import { requirePublishedProject } from '@/publication';
import HubContents from '@/components/hub-contents.reactive';

export default async function ProjectHub({ projectId }: { projectId: string }) {
  await requirePublishedProject(projectId);
  return <HubContents projectId={projectId} />;
}
