import { Handshake, Rocket, Users } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { requireWorkspace } from '@/server/auth/context';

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
  await requireWorkspace();
  return (
    <>
      <section className="border-ink border-t-4 pt-8 pb-10">
        <h1 className="max-w-[14ch] text-4xl leading-[1.02] font-extrabold tracking-tight sm:text-6xl">
          You don&apos;t need a <span className="text-red">sales team</span> yet.
        </h1>
        <p className="text-muted-foreground mt-5 max-w-[56ch] text-lg">
          FlareFlo finds the right buyers and investors, writes to them the way you would, and lines
          up the meetings. You just say yes.
        </p>
      </section>
      <section className="bg-ink text-background flex flex-wrap items-center justify-between gap-5 rounded-lg p-6">
        <div>
          <p className="mb-1 text-sm font-semibold opacity-75">Do this next</p>
          <h2 className="text-xl font-bold">Tell FlareFlo who you sell to</h2>
          <p className="mt-1 opacity-75">10 quick answers. It takes about 5 minutes.</p>
        </div>
        <Button asChild size="lg">
          <Link href="/ideal-customer">Start here</Link>
        </Button>
      </section>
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
