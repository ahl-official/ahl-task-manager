import { redirect } from 'next/navigation';
import { getSession } from '@/lib/utils/auth';
import { adminGetAllUsers } from '@/lib/firebase/users';
import ChecklistTasklistClient from '@/components/admin/ChecklistTasklistClient';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export default async function AdminChecklistTasklistPage() {
  const session = await getSession();
  if (!session) redirect('/login');
  if (session.role !== 'admin') redirect('/portal');

  const users = await adminGetAllUsers();
  const activeUsers = users
    .filter(u => u.isActive !== false)
    .map(u => ({
      uid: u.uid,
      name: u.name,
      department: u.department,
      role: u.role,
      isActive: u.isActive,
    }));

  return (
    <div className="p-6">
      <ChecklistTasklistClient users={activeUsers} />
    </div>
  );
}
