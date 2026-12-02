'use client';

import PortalErrorCard from '@/components/shared/PortalErrorCard';

export default function PortalTabError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <PortalErrorCard error={error} reset={reset} createTaskHref="/portal/create-task" />;
}
