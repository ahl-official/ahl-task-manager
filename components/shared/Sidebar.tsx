'use client';
import { clearTaskStorage } from '@/lib/utils/pendingCreatedTask';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard, CheckSquare, Users, Calendar,
  BarChart2, RefreshCw, PlusCircle, LogOut, Menu, X,
  Building2, ListChecks, HelpCircle, Layers, Trash2, ClipboardList,
  Lightbulb, Mic,
} from 'lucide-react';
import { useState, useEffect } from 'react';
import { cn } from '@/lib/utils';
import { auth } from '@/lib/firebase/client';
import { signOut } from 'firebase/auth';
import { toast } from 'sonner';
import type { SessionUser } from '@/types';

const ADMIN_NAV = [
  { href: '/admin',             icon: LayoutDashboard, label: 'Dashboard' },
  { href: '/admin/checklist',   icon: ListChecks,      label: 'Checklist'  },
  { href: '/admin/checklist-tasklist', icon: ClipboardList, label: 'Task List' },
  { href: '/admin/fms',         icon: Layers,          label: 'FMS'        },
  { href: '/admin/tasks',       icon: CheckSquare,     label: 'All Tasks'  },
  { href: '/admin/deleted',     icon: Trash2,          label: 'Deleted'    },
  { href: '/admin/calendar',    icon: Calendar,        label: 'Calendar'   },
  { href: '/admin/create-task', icon: PlusCircle,      label: 'Create Task'},
  { href: '/admin/drafts',      icon: Mic,             label: "Sir Voice Drafts"},
  { href: '/admin/revisions',   icon: RefreshCw,       label: 'Revisions'  },
  { href: '/admin/scores',      icon: BarChart2,       label: 'Scores'     },
  { href: '/admin/monthly-scores', icon: BarChart2,    label: 'Monthly Scores' },
  { href: '/admin/users',       icon: Users,           label: 'Team'       },
  { href: '/admin/ideas',       icon: Lightbulb,       label: 'Idea List'  },
  { href: '/admin/help',        icon: HelpCircle,      label: 'Help'       },
];

const USER_NAV = [
  { href: '/portal',             icon: LayoutDashboard, label: 'My Tasks'       },
  { href: '/portal/checklist',   icon: ListChecks,      label: 'Checklist'      },
  { href: '/portal/fms',         icon: Layers,          label: 'FMS'            },
  { href: '/portal/department',  icon: Building2,       label: 'Dept Tasks'     },
  { href: '/portal/revisions',   icon: RefreshCw,       label: 'Revisions'      },
  { href: '/portal/create-task', icon: PlusCircle,      label: 'Create Task'    },
  { href: '/portal/scores',      icon: BarChart2,       label: 'My Score'       },
  { href: '/portal/ideas',       icon: Lightbulb,       label: 'Idea List'      },
  { href: '/portal/help',        icon: HelpCircle,      label: 'Help'           },
];

type NavItem = { href: string; icon: typeof LayoutDashboard; label: string };

function SidebarContent({
  role, session, nav, currentPath, pendingRevisions, pendingIdeaDead, onNavClick, onLogout,
}: {
  role: 'admin' | 'user';
  session: SessionUser;
  nav: NavItem[];
  currentPath: string;
  pendingRevisions: number | null;
  pendingIdeaDead: number;
  onNavClick: (href: string, event: React.MouseEvent) => void;
  onLogout: () => void;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Logo */}
      <div className="shrink-0 px-5 py-5 border-b border-gray-100">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-brand-600 text-white text-xs font-bold flex items-center justify-center">
            AHL
          </div>
          <div>
            <p className="text-sm font-semibold text-gray-900">Task Manager</p>
            <p className="text-[11px] text-gray-400 capitalize">{role} portal</p>
          </div>
        </div>
      </div>

      {/* Nav */}
      <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4 space-y-0.5">
        {nav.map(({ href, icon: Icon, label }) => {
          const active =
            currentPath === href ||
            (href !== '/admin' && href !== '/portal' && currentPath.startsWith(`${href}/`));
          return (
            <Link
              key={href}
              href={href}
              prefetch={false}
              onClick={event => onNavClick(href, event)}
              className={cn(
                'flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors',
                active
                  ? 'bg-brand-50 text-brand-700'
                  : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900',
              )}
            >
              <Icon size={17} className={active ? 'text-brand-600' : ''} />
              <span className="flex-1 truncate">{label}</span>
              {(href === '/admin/revisions' || href === '/portal/revisions') && typeof pendingRevisions === 'number' && pendingRevisions > 0 && (
                <span className="ml-auto rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                  {pendingRevisions}
                </span>
              )}
              {href === '/admin/ideas' && pendingIdeaDead > 0 && (
                <span className="ml-auto rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                  {pendingIdeaDead}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      {/* User */}
      <div className="shrink-0 px-3 pb-4 border-t border-gray-100 pt-3">
        <div className="flex items-center gap-3 px-3 py-2 mb-1">
          <div className="w-8 h-8 rounded-full bg-brand-100 text-brand-700 text-xs font-semibold flex items-center justify-center">
            {session.name.slice(0, 2).toUpperCase()}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-gray-900 truncate">{session.name}</p>
            <p className="text-[11px] text-gray-400 truncate">{session.department}</p>
          </div>
        </div>
        <button
          onClick={onLogout}
          className="flex items-center gap-3 px-3 py-2 w-full rounded-xl text-sm text-gray-500 hover:bg-red-50 hover:text-red-600 transition-colors"
        >
          <LogOut size={15} />
          Sign out
        </button>
      </div>
    </div>
  );
}

export default function Sidebar({
  role,
  session,
  }: {
  role: 'admin' | 'user';
  session: SessionUser;
}) {
  const pathname = usePathname();
  const router   = useRouter();
  const [open, setOpen] = useState(false);
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const [pendingRevisions, setPendingRevisions] = useState<number | null>(null);
  const [pendingIdeaDead, setPendingIdeaDead] = useState(0);

  useEffect(() => {
    setPendingHref(null);
  }, [pathname]);

  useEffect(() => {
    const onRevCount = (event: Event) => {
      const detail = (event as CustomEvent<number>).detail;
      if (typeof detail === 'number') setPendingRevisions(detail);
    };
    window.addEventListener('revisions-pending-count', onRevCount);
    return () => window.removeEventListener('revisions-pending-count', onRevCount);
  }, []);

  useEffect(() => {
    if (pendingRevisions !== null) return;
    let cancelled = false;
    fetch('/api/revisions?paginate=true&page=1&limit=1&status=pending', { cache: 'no-store' })
      .then(res => res.json())
      .then(json => {
        if (!cancelled && json?.success && typeof json?.pagination?.total === 'number') {
          setPendingRevisions(json.pagination.total);
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [pendingRevisions]);

  useEffect(() => {
    if (role !== 'admin') return;
    let cancelled = false;
    const refresh = () => {
      fetch('/api/ideas?status=Dead%20Requested', { cache: 'no-store' })
        .then(res => res.json())
        .then(json => {
          if (!cancelled && json?.success && Array.isArray(json.data)) setPendingIdeaDead(json.data.length);
        })
        .catch(() => {});
    };
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener('idea-dead-pending-change', refresh);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('idea-dead-pending-change', refresh);
    };
  }, [role]);

  const nav = role === 'admin'
    ? ADMIN_NAV
    : USER_NAV.filter(item =>
        (item.href !== '/portal/department' || session.role === 'leader') &&
        (item.href !== '/portal/create-task' || session.role !== 'intern'),
      );

  async function handleLogout() {
    clearTaskStorage();
    await signOut(auth);
    await fetch('/api/auth/session', { method: 'DELETE' });
    toast.success('Logged out');
    router.push('/login');
  }

  const currentPath = pendingHref || pathname;

  function onNavClick(href: string, event: React.MouseEvent) {
    setPendingHref(href);
    setOpen(false);
    // Other visits refresh via pathname; only an ordinary click on the current tab needs an event.
    if (role === 'admin' && href === pathname && ['/admin', '/admin/tasks', '/admin/create-task'].includes(href)
      && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      window.dispatchEvent(new CustomEvent('verification-bell-refresh'));
    }
  }

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="hidden md:flex flex-col w-[var(--sidebar-width)] bg-white border-r border-gray-100 shrink-0 h-screen">
        <SidebarContent
          role={role} session={session} nav={nav} currentPath={currentPath}
          pendingRevisions={pendingRevisions} pendingIdeaDead={pendingIdeaDead}
          onNavClick={onNavClick} onLogout={handleLogout}
        />
      </aside>

      {/* Mobile hamburger */}
      <button
        className="md:hidden fixed top-4 left-4 z-50 p-2 bg-white rounded-xl shadow-card border border-gray-100"
        onClick={() => setOpen(!open)}
      >
        {open ? <X size={18} /> : <Menu size={18} />}
      </button>

      {/* Mobile drawer */}
      {open && (
        <>
          <div
            className="md:hidden fixed inset-0 z-40 bg-black/20"
            onClick={() => setOpen(false)}
          />
          <aside className="md:hidden fixed left-0 top-0 bottom-0 z-50 w-64 bg-white border-r border-gray-100">
            <SidebarContent
              role={role} session={session} nav={nav} currentPath={currentPath}
              pendingRevisions={pendingRevisions} pendingIdeaDead={pendingIdeaDead}
              onNavClick={onNavClick} onLogout={handleLogout}
            />
          </aside>
        </>
      )}
    </>
  );
}
