import { Card } from '@/components/ui/card';

interface EmptyCardProps {
  title: string;
  text: string;
  children?: React.ReactNode;
}

export function EmptyCard({ title, text, children }: EmptyCardProps) {
  return (
    <Card className="items-center gap-3 border-dashed px-6 py-12 text-center shadow-none">
      <h2 className="text-xl font-bold">{title}</h2>
      <p className="text-muted-foreground max-w-[52ch]">{text}</p>
      {children}
    </Card>
  );
}
