import { NativeSelect } from './native-select';

export function RoleSelect(props: React.ComponentProps<'select'>) {
  return (
    <NativeSelect {...props}>
      <option value="member">Member</option>
      <option value="admin">Admin</option>
    </NativeSelect>
  );
}
