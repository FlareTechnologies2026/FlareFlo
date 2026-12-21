import { EmptyCard } from '@/components/empty-card';

export function JoinFirst({ count }: { count: number }) {
  return (
    <EmptyCard
      title={
        count
          ? `${count.toLocaleString('en-US')} ${count === 1 ? 'founder has' : 'founders have'} a seat`
          : 'Be the first founder here'
      }
      text="Only members see who is in the club. Claim your seat to meet them."
    />
  );
}
