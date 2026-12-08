import { getSession } from '@/lib/utils/auth';
import { adminGetPaginatedRevisions } from '@/lib/firebase/revisions';
import { adminGetTasksByIds, serializeTask } from '@/lib/firebase/tasks';
import { adminGetAllUsers } from '@/lib/firebase/users';
import RevisionsClient from '@/components/shared/RevisionsClient';
import { filterTasksForSession, filterUsersForSession } from '@/lib/utils/access';
import { hydrateTasksWithUsers } from '@/lib/utils/taskHydration';

export default async function PortalRevisionsPage() {
  const session = await getSession();
  if (!session) return null;

  const visibleForUid = session.role === 'leader' ? undefined : session.uid;
  const department = session.role === 'leader' ? session.department : undefined;

  const [result, allUsers, resolvedResult] = await Promise.all([
    adminGetPaginatedRevisions({ page: 1, limit: 50, status: 'pending', visibleForUid, department }),
    adminGetAllUsers(),
    adminGetPaginatedRevisions({ page: 1, limit: 1, status: 'resolved', visibleForUid, department }),
  ]);
  const allTasks = await adminGetTasksByIds(result.items.map(revision => revision.taskId));
  const visibleUsers = filterUsersForSession(session, allUsers);
  const tasks = filterTasksForSession(session, hydrateTasksWithUsers(allTasks, visibleUsers));
  const serializedTasks = tasks.map(serializeTask);

  const serializedRevisions = result.items.map(r => ({
    ...r,
    requestedDate: r.requestedDate?.toDate().toISOString() ?? null,
    decidedAt:     r.decidedAt?.toDate().toISOString() ?? null,
    createdAt:     r.createdAt?.toDate().toISOString() ?? null,
  }));
  const pendingCount = result?.pagination?.total ?? serializedRevisions.length;
  const resolvedCount = resolvedResult?.pagination?.total ?? 0;

  return (
    <div className="p-4 sm:p-6">
      <div className="mb-5 sm:mb-6">
        <h1 className="text-xl font-semibold text-gray-900">Revision Requests</h1>
        <p className="mt-0.5 text-sm text-gray-500">{pendingCount + resolvedCount} submitted or pending requests ({pendingCount} pending)</p>
      </div>
      <RevisionsClient
        initialRevisions={serializedRevisions}
        initialTasks={serializedTasks}
        initialPagination={result?.pagination || { page: 1, limit: 50, total: serializedRevisions.length, totalPages: 1, hasMore: false }}
        initialPendingCount={pendingCount}
        initialResolvedCount={resolvedCount}
        role="user"
        currentUid={session.uid}
      />
    </div>
  );
}

