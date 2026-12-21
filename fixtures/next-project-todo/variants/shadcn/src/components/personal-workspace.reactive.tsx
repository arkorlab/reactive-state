import { currentUser } from '@arkorlab/reactive-state/server';
import { hasWorkspaceAccess } from '@/hub-access';
import BoardLink from '@/components/board-link.reactive';
import MemberWorkspace from '@/components/member-workspace.reactive';

export default async function PersonalWorkspace({ projectId }: { projectId: string }) {
  const user = await currentUser();
  if (user === null) {
    return <p data-testid="personal-signed-out">サインインすると自分の作業スペースを開けます。</p>;
  }
  const allowed = await hasWorkspaceAccess(user, projectId);
  if (!allowed) {
    return <p data-testid="personal-no-access">このプロジェクトの作業スペースは利用できません。</p>;
  }
  return (
    <section key={user.id} data-testid="personal-workspace" data-personal-user={user.id}>
      <h2>{user.id} の作業スペース</h2>
      <BoardLink projectId={projectId} />
      <MemberWorkspace key={`${projectId}:${user.id}`} projectId={projectId} />
    </section>
  );
}
