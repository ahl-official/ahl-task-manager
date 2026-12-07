import IdeasClient from '@/components/admin/IdeasClient';
import { adminGetAllUsers } from '@/lib/firebase/users';
import { getSession } from '@/lib/utils/auth';

export default async function PortalIdeasPage() {
  const [users, session] = await Promise.all([adminGetAllUsers(), getSession()]);
  const activeUsers = users
    .filter(u => u.isActive)
    .map(u => ({ uid: u.uid, name: u.name, department: u.department, role: u.role }));

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-gray-900">Idea List</h1>
        <p className="text-sm text-gray-500 mt-0.5">Ideas tagged to your department from the WhatsApp group</p>
      </div>
      <IdeasClient users={activeUsers} isAdmin={false} role={session?.role} myDepartment={session?.department} currentUid={session?.uid} />
    </div>
  );
}
