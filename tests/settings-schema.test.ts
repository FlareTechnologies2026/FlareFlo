import { describe, expect, it } from 'vitest';
import { settingsSchema } from '@/lib/settings-schema';

const valid = {
  name: 'Northwind',
  senderName: 'Riya',
  bookingUrl: '',
  onApprove: 'draft',
  dailySendCap: '50',
  emailFooter: '',
};
const ok = (change: object) => settingsSchema.safeParse({ ...valid, ...change }).success;

describe('settingsSchema', () => {
  it('reads form values', () => {
    expect(settingsSchema.parse(valid).dailySendCap).toBe(50);
  });
  it('only takes https booking links', () => {
    expect(ok({ bookingUrl: 'https://cal.com/riya' })).toBe(true);
    expect(ok({ bookingUrl: 'http://cal.com/riya' })).toBe(false);
    expect(ok({ bookingUrl: 'javascript:alert(1)' })).toBe(false);
    expect(ok({ bookingUrl: 'https://' })).toBe(false);
  });
  it('limits the daily cap', () => {
    for (const dailySendCap of ['0', '', '2.5', '2001', 'ten'])
      expect(ok({ dailySendCap })).toBe(false);
  });
});
