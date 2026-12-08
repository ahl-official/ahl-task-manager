import { adminGetPaginatedRevisions } from '@/lib/firebase/revisions';
import { getSession } from '@/lib/utils/auth';
import { adminGetTasksByIds, serializeTask } from '@/lib/firebase/tasks';
import { adminGetAllUsers } from '@/lib/firebase/users';
import RevisionsClient from '@/components/shared/RevisionsClient';
import { hydrateTasksWithUsers } from '@/lib/utils/taskHydration';

export default async function AdminRevisionsPage() {
  const session = await getSession();
  if (!session) return null;

  const [result, users, resolvedResult] = await Promise.all([
    adminGetPaginatedRevisions({ page: 1, limit: 50, status: 'pending' }),
    adminGetAllUsers(),
    adminGetPaginatedRevisions({ page: 1, limit: 1, status: 'resolved' }),
  ]);
  const tasks = await adminGetTasksByIds(result.items.map(revision => revision.taskId));

  const revisions = result.items.map(r => ({
    ...r,
    requestedDate: r.requestedDate?.toDate().toISOString() ?? null,
    decidedAt:     r.decidedAt?.toDate().toISOString() ?? null,
    createdAt:     r.createdAt?.toDate().toISOString() ?? null,
  }));

  const hydratedTasks = hydrateTasksWithUsers(tasks, users);
  const serializedTasks = hydratedTasks.map(serializeTask);
  const pendingCount = result?.pagination?.total ?? revisions.length;
  const resolvedCount = resolvedResult?.pagination?.total ?? 0;

  return (
    <div className="p-4 sm:p-6">
      <div className="mb-5 sm:mb-6">
        <h1 className="text-xl font-semibold text-gray-900">Revision Requests</h1>
        <p className="mt-0.5 text-sm text-gray-500">{pendingCount + resolvedCount} revision requests ({pendingCount} pending)</p>
      </div>
      <RevisionsClient
        initialRevisions={revisions}
        initialTasks={serializedTasks}
        initialPagination={result?.pagination || { page: 1, limit: 50, total: revisions.length, totalPages: 1, hasMore: false }}
        initialPendingCount={pendingCount}
        initialResolvedCount={resolvedCount}
        role="admin"
        currentUid={session.uid}
      />
    </div>
  );
}

