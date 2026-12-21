import { cn } from 'cn';
import { Field } from '@/components/field';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { SAVE_STATUS_TEXT, type SaveStatus } from '@/components/use-autosave';
import type { RaiseForm } from '@/lib/raise';

export type RaiseErrors = { company?: string; what?: string };

interface RaiseAnswersProps {
  form: RaiseForm;
  onChange: (patch: Partial<RaiseForm>) => void;
  status: SaveStatus;
  errors: RaiseErrors;
}

export function RaiseAnswers({ form, onChange, status, errors }: RaiseAnswersProps) {
  const props = (key: keyof RaiseForm) => ({
    value: form[key],
    maxLength: 1000,
    autoComplete: 'off',
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      onChange({ [key]: e.target.value }),
  });
  return (
    <Card className="shadow-none">
      <CardHeader className="flex items-baseline justify-between gap-3">
        <CardTitle>
          <h2>About your raise</h2>
        </CardTitle>
        <p
          role="status"
          className={cn('text-sm', status === 'failed' ? 'text-red' : 'text-muted-foreground')}
        >
          {SAVE_STATUS_TEXT[status]}
        </p>
      </CardHeader>
      <CardContent className="grid gap-5">
        <Field id="company" label="Company" error={errors.company}>
          <Input {...props('company')} />
        </Field>
        <Field id="what" label="What you do, and for whom" error={errors.what}>
          <Textarea rows={2} {...props('what')} />
        </Field>
        <Field id="sector" label="Sector" hint="Separate with commas. We search with the first 3.">
          <Input {...props('sector')} />
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field id="stage" label="Stage">
            <Input placeholder="Pre-seed" {...props('stage')} />
          </Field>
          <Field id="raising" label="Raising">
            <Input placeholder="$150K to $300K" {...props('raising')} />
          </Field>
          <Field id="basedIn" label="Your company is based in">
            <Input {...props('basedIn')} />
          </Field>
          <Field id="cheque" label="Cheque size per investor">
            <Input {...props('cheque')} />
          </Field>
        </div>
        <Field
          id="investorLocations"
          label="Where should investors be?"
          hint="We search here, not where your company is. Leave it empty to search everywhere."
        >
          <Input {...props('investorLocations')} />
        </Field>
        <Field id="investorType" label="Investor type" optional>
          <Input placeholder="Seed funds, angels" {...props('investorType')} />
        </Field>
        <Field id="traction" label="Traction" optional>
          <Input
            placeholder="Monthly revenue, growth, users, big customers"
            {...props('traction')}
          />
        </Field>
      </CardContent>
    </Card>
  );
}
