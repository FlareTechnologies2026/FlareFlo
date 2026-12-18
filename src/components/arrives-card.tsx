import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export function ArrivesCard({ phase, children }: { phase: number; children: React.ReactNode }) {
  return (
    <Card className="border-dashed shadow-none">
      <CardHeader>
        <CardTitle>
          <h2>Arrives in Phase {phase}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="text-muted-foreground">{children}</CardContent>
    </Card>
  );
}
