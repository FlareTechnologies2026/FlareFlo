interface PageHeaderProps {
  kicker: string;
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}

export function PageHeader({ kicker, title, subtitle, action }: PageHeaderProps) {
  return (
    <header className="border-ink mb-8 flex flex-wrap items-end justify-between gap-4 border-t-4 pt-5">
      <div className="min-w-0">
        <p className="text-red mb-2 text-sm font-semibold">{kicker}</p>
        <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">{title}</h1>
        {subtitle && <p className="text-muted-foreground mt-2 max-w-[60ch]">{subtitle}</p>}
      </div>
      {action}
    </header>
  );
}
