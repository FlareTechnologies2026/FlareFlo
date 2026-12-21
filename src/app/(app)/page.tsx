import { cn } from 'cn';
import { Check, Handshake, Rocket, Users } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { requireWorkspace } from '@/server/auth/context';
import { getHome, whatNext, type Home } from '@/server/services/home';
import { ShowExample } from './example';

const MODULES = [
  {
    title: 'Get customers',
    text: 'Find people who should buy from you. Message them on LinkedIn and email, in your voice.',
    icon: Users,
    href: '/leads',
    cta: 'Find buyers',
  },
  {
    title: 'Raise money',
    text: 'Upload your deck. Get feedback, then investors who back companies like yours.',
    icon: Rocket,
    href: '/investors',
    cta: 'Find investors',
  },
  {
    title: 'Meet founders',
    text: "A private founders' club. Book 1:1s, swap referrals, find partners.",
    icon: Handshake,
    href: '/network',
    cta: 'Join the club',
  },
];

export default async function HomePage() {
  const { workspace } = await requireWorkspace();
  const home = await getHome(workspace.id);
  const next = whatNext(home);
  return (
    <>
      <section className="border-ink grid items-start gap-8 border-t-4 pt-8 pb-10 md:grid-cols-[minmax(0,1fr)_260px]">
        <div>
          <h1 className="max-w-[14ch] text-4xl leading-[1.02] font-extrabold tracking-tight sm:text-6xl">
            You don&apos;t need a <span className="text-red">sales team</span> yet.
          </h1>
          <p className="text-muted-foreground mt-5 max-w-[56ch] text-lg">
            FlareFlo finds the right buyers and investors, writes to them the way you would, and
            lines up the meetings. You just say yes.
          </p>
        </div>
        <Line counts={home.counts} />
      </section>
      <section className="bg-ink text-background flex flex-wrap items-center justify-between gap-5 rounded-lg p-6">
        <div>
          <p className="mb-1 text-sm font-semibold opacity-75">Do this next</p>
          <h2 className="text-xl font-bold">{next.title}</h2>
          <p className="mt-1 opacity-75">{next.text}</p>
        </div>
        <Button asChild size="lg">
          <Link href={next.href}>{next.cta}</Link>
        </Button>
      </section>
      <Checklist done={home.done} canShowExample={!home.counts.people} />
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        {MODULES.map(({ title, text, icon: Icon, href, cta }) => (
          <Card key={href} className="gap-3 p-6 shadow-none">
            <Icon aria-hidden="true" className="text-red size-7" />
            <h2 className="text-xl font-bold">{title}</h2>
            <p className="text-muted-foreground flex-1">{text}</p>
            <Button asChild variant="outline" className="self-start">
              <Link href={href}>{cta}</Link>
            </Button>
          </Card>
        ))}
      </div>
    </>
  );
}

/** The red line from a stranger to a reply, with live numbers. */
function Line({ counts }: { counts: Home['counts'] }) {
  const stops = [
    { label: 'People found', count: counts.people, href: '/leads' },
    { label: 'Waiting for your OK', count: counts.waiting, href: '/approvals', hot: true },
    { label: 'Messages out', count: counts.out, href: '/approvals?done=1' },
    { label: 'Replies', count: counts.replies, href: '/replies' },
  ];
  return (
    <ol aria-label="Where things are" className="border-red ml-2 grid gap-6 border-l-4 py-1">
      {stops.map(({ label, count, href, hot }) => (
        <li key={label} className="relative pl-6">
          <span
            aria-hidden="true"
            className="border-red bg-background absolute top-1.5 -left-[11px] size-[18px] rounded-full border-4"
          />
          <Link href={href} className="group block">
            <span
              className={cn(
                'block text-3xl leading-none font-extrabold tabular-nums',
                hot && count > 0 && 'text-red',
              )}
            >
              {count.toLocaleString('en-US')}
            </span>
            <span className="text-muted-foreground text-sm font-medium group-hover:underline">
              {label}
            </span>
          </Link>
        </li>
      ))}
    </ol>
  );
}

function Checklist({ done, canShowExample }: { done: Home['done']; canShowExample: boolean }) {
  const steps = [
    { label: 'Connect Apollo', done: done.apollo, href: '/settings#tools' },
    { label: 'Connect Gmail', done: done.gmail, href: '/settings#tools' },
    { label: 'Fill in "Who you sell to"', done: done.icp, href: '/ideal-customer' },
    { label: 'Find buyers', done: done.buyers, href: '/leads' },
    { label: 'Approve your first message', done: done.approved, href: '/approvals' },
  ];
  const left = steps.filter((step) => !step.done).length;
  if (!left) return null;
  return (
    <Card className="mt-4 gap-4 p-6 shadow-none">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold">
          Set up FlareFlo{' '}
          <span className="text-muted-foreground text-sm font-medium tabular-nums">
            {steps.length - left} of {steps.length} done
          </span>
        </h2>
        {canShowExample && <ShowExample />}
      </div>
      <ul className="grid gap-x-6 sm:grid-cols-2">
        {steps.map((step) => (
          <li key={step.label} className="flex items-center gap-3 border-t py-2.5">
            <span
              aria-hidden="true"
              className={cn(
                'grid size-5 shrink-0 place-items-center rounded-full border',
                step.done && 'bg-ok border-ok text-background',
              )}
            >
              {step.done && <Check className="size-3.5" />}
            </span>
            {step.done ? (
              <span className="text-muted-foreground">
                {step.label}
                <span className="sr-only"> (done)</span>
              </span>
            ) : (
              <Link href={step.href} className="font-medium underline underline-offset-4">
                {step.label}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
