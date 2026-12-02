'use client';

import PortalErrorCard from '@/components/shared/PortalErrorCard';

export default function AdminError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <PortalErrorCard error={error} reset={reset} createTaskHref="/admin/create-task" />;
}
