import { cn } from 'cn';

export function RoleSelect({ className, ...props }: React.ComponentProps<'select'>) {
  return (
    <select
      className={cn(
        'bg-background focus-visible:ring-ring/50 h-9 rounded-md border px-2.5 text-sm outline-none focus-visible:ring-[3px]',
        className,
      )}
      {...props}
    >
      <option value="member">Member</option>
      <option value="admin">Admin</option>
    </select>
  );
}
