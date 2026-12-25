'use client';

import { useCallback, useRef, useState } from 'react';

interface ConfirmOptions {
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
}

/**
 * Promise-based replacement for window.confirm(), styled to match the app
 * instead of the browser's unstyled, blocking native dialog. Usage:
 *
 *   const { confirm, dialog } = useConfirmDialog();
 *   if (!(await confirm('Delete this?'))) return;
 *   return <>{dialog}{...rest of the component}</>;
 */
export function useConfirmDialog() {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const resolverRef = useRef<((value: boolean) => void) | null>(null);

  const confirm = useCallback((input: ConfirmOptions | string) => {
    const opts: ConfirmOptions = typeof input === 'string' ? { message: input } : input;
    setOptions(opts);
    return new Promise<boolean>(resolve => {
      resolverRef.current = resolve;
    });
  }, []);

  const handle = useCallback((result: boolean) => {
    setOptions(null);
    resolverRef.current?.(result);
    resolverRef.current = null;
  }, []);

  const dialog = options ? (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      onClick={() => handle(false)}
    >
      <div
        className="w-full max-w-sm rounded-lg bg-white p-5 shadow-xl"
        onClick={e => e.stopPropagation()}
      >
        {options.title && <h3 className="mb-2 text-sm font-semibold text-gray-900">{options.title}</h3>}
        <p className="whitespace-pre-line text-sm text-gray-700">{options.message}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => handle(false)}
            className="btn-secondary px-3 py-1.5 text-sm"
          >
            {options.cancelLabel || 'Cancel'}
          </button>
          <button
            type="button"
            onClick={() => handle(true)}
            autoFocus
            className={
              options.destructive
                ? 'rounded-md bg-red-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-red-700'
                : 'rounded-md bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-700'
            }
          >
            {options.confirmLabel || 'Confirm'}
          </button>
        </div>
      </div>
    </div>
  ) : null;

  return { confirm, dialog };
}
