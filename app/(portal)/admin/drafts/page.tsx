import { adminGetAllUsers } from '@/lib/firebase/users';
import { getSession } from '@/lib/utils/auth';
import DraftsClient from '@/components/admin/DraftsClient';

export default async function VoiceDraftsPage() {
  const [session, users] = await Promise.all([getSession(), adminGetAllUsers({ fresh: true })]);
  const team = users
    .filter(user => user.isActive !== false)
    .map(user => ({ uid: user.uid, name: user.name }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return <DraftsClient team={team} currentUid={session?.uid ?? ''} />;
}
