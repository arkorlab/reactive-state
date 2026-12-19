import BoardContents from '@/components/board-contents.reactive';
import PersonalWorkspace from '@/components/personal-workspace.reactive';

// No early-partial-display requirement in this probe. Sharing must not require Suspense markup.
export default function HubContents({ projectId }: { projectId: string }) {
  return (
    <main data-testid="hub" data-project-id={projectId}>
      <BoardContents projectId={projectId} />
      <PersonalWorkspace projectId={projectId} />
    </main>
  );
}
