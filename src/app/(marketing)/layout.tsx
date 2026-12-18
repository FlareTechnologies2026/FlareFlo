import { Logo } from '@/components/logo';

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5 py-12">
      <Logo />
      <div className="border-ink mt-8 border-t-4 pt-6">{children}</div>
    </main>
  );
}
