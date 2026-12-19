'use client';

import {
  Check,
  Handshake,
  House,
  Inbox,
  Rocket,
  Settings,
  Target,
  Users,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { cn } from 'cn';
import type { ConnectedTool } from '@/server/services/integrations';
import { Logo } from './logo';

const NAV: [href: string, label: string, icon: LucideIcon][] = [
  ['/', 'Home', House],
  ['/ideal-customer', 'Who you sell to', Target],
  ['/leads', 'Find buyers', Users],
  ['/approvals', 'Approve', Check],
  ['/replies', 'Replies', Inbox],
  ['/investors', 'Raise money', Rocket],
  ['/network', 'Meet founders', Handshake],
  ['/settings', 'Settings', Settings],
];

const STATUS: Record<ConnectedTool['status'], { label: string; dot: string }> = {
  missing: { label: 'Not added', dot: 'bg-muted-foreground/50' },
  connected: { label: 'Connected', dot: 'bg-ok' },
  reauth: { label: 'Reconnect', dot: 'bg-red' },
  ready: { label: 'Ready', dot: 'bg-ok' },
  unavailable: { label: 'Unavailable', dot: 'bg-red' },
};

interface SidebarProps {
  tools: ConnectedTool[];
  workspaceName: string;
  waitingCount: number;
  account: React.ReactNode;
}

export function Sidebar({ tools, workspaceName, waitingCount, account }: SidebarProps) {
  const pathname = usePathname();
  const activeLink = useRef<HTMLAnchorElement>(null);

  // On phones the menu scrolls sideways. Keep the current page's item in view.
  useEffect(() => {
    activeLink.current?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [pathname]);

  return (
    <aside className="bg-background sticky top-0 z-10 flex min-w-0 items-center gap-2 overflow-x-auto border-b px-3 py-2.5 md:h-dvh md:flex-col md:items-stretch md:overflow-y-auto md:border-r md:border-b-0 md:px-3.5 md:py-5">
      <div className="pr-2 md:px-2.5 md:pb-4">
        <Logo />
        <p className="text-muted-foreground mt-4 hidden truncate text-sm font-medium md:block">
          {workspaceName}
        </p>
      </div>
      <nav aria-label="Main" className="flex gap-1 md:flex-col">
        {NAV.map(([href, label, Icon]) => {
          const active = href === '/' ? pathname === '/' : pathname.startsWith(href);
          return (
            <Link
              key={href}
              href={href}
              ref={active ? activeLink : undefined}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[15px] font-medium whitespace-nowrap',
                active ? 'bg-ink text-background font-semibold' : 'hover:bg-soft',
              )}
            >
              <Icon aria-hidden="true" className="size-4.5 shrink-0" />
              {label}
              {href === '/approvals' && waitingCount > 0 && (
                <span className="bg-primary text-primary-foreground ml-auto rounded-full px-1.5 text-xs leading-5 font-semibold tabular-nums">
                  {waitingCount}
                  <span className="sr-only"> waiting</span>
                </span>
              )}
            </Link>
          );
        })}
      </nav>
      <div className="mt-auto hidden gap-4 pt-6 md:grid">
        <section aria-labelledby="tools-heading" className="border-t px-2.5 pt-4 text-sm">
          <h2 id="tools-heading" className="text-muted-foreground mb-2 text-xs font-semibold">
            Connected tools
          </h2>
          <ul className="grid gap-2">
            {tools.map((tool) => (
              <li key={tool.id} className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className={cn('size-2 shrink-0 rounded-full', STATUS[tool.status].dot)}
                />
                {tool.label}
                {tool.status === 'reauth' ? (
                  <Link href="/settings#tools" className="text-red ml-auto text-xs underline">
                    {STATUS.reauth.label}
                  </Link>
                ) : (
                  <span className="text-muted-foreground ml-auto text-xs">
                    {STATUS[tool.status].label}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
        {account}
      </div>
    </aside>
  );
}
