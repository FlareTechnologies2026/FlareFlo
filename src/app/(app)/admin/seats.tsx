'use client';

import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm-provider';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useFailureToast } from '@/components/use-failure-toast';
import { freeSeat } from './actions';

interface Seat {
  id: string;
  category: string;
  city: string;
  name: string;
  company: string;
  claimedAt: string;
}

export function Seats({ seats }: { seats: Seat[] }) {
  const confirm = useConfirm();
  const showFailure = useFailureToast();

  async function free({ id, category, city, name }: Seat) {
    const sure = await confirm({
      title: `Free the ${category} seat in ${city}?`,
      text: `${name || 'The founder'} leaves the list, and anyone can claim this seat.`,
      confirmLabel: 'Free the seat',
    });
    if (!sure) return;
    const result = await freeSeat(id).catch(() => null);
    if (!result?.ok) return showFailure(result);
    toast.success('The seat is free.');
  }

  return (
    <section aria-labelledby="seats-heading">
      <h2 id="seats-heading" className="mb-3 text-xl font-bold">
        Club seats ({seats.length})
      </h2>
      <div className="rounded-lg border">
        <Table className="min-w-[640px]">
          <TableHeader>
            <TableRow>
              <TableHead className="pl-3">Seat</TableHead>
              <TableHead>City</TableHead>
              <TableHead>Founder</TableHead>
              <TableHead>Since</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {seats.map((seat) => (
              <TableRow key={seat.id}>
                <TableCell className="pl-3 font-semibold">{seat.category}</TableCell>
                <TableCell>{seat.city}</TableCell>
                <TableCell>
                  {seat.name}, {seat.company}
                </TableCell>
                <TableCell>{seat.claimedAt.slice(0, 10)}</TableCell>
                <TableCell className="text-right">
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`Free the ${seat.category} seat in ${seat.city}`}
                    onClick={() => free(seat)}
                  >
                    Free
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}
