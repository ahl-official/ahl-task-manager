import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getSession } from '@/lib/utils/auth';
import RecordTasksClient from '@/components/admin/RecordTasksClient';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Record Tasks', manifest: '/record/manifest.webmanifest' };

export default async function RecordPage() {
  const session = await getSession();
  if (!session) redirect('/login');
  if (session.role !== 'admin') redirect('/portal');
  return <RecordTasksClient />;
}
