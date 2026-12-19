/** Zoho keeps each customer's data in one region, with its own addresses. India is Flare's. */
export const ZOHO_CENTRES = {
  in: { label: 'India (zoho.in)', accounts: 'accounts.zoho.in', crm: 'crm.zoho.in' },
  com: { label: 'United States (zoho.com)', accounts: 'accounts.zoho.com', crm: 'crm.zoho.com' },
  eu: { label: 'Europe (zoho.eu)', accounts: 'accounts.zoho.eu', crm: 'crm.zoho.eu' },
  au: {
    label: 'Australia (zoho.com.au)',
    accounts: 'accounts.zoho.com.au',
    crm: 'crm.zoho.com.au',
  },
  jp: { label: 'Japan (zoho.jp)', accounts: 'accounts.zoho.jp', crm: 'crm.zoho.jp' },
  ca: {
    label: 'Canada (zohocloud.ca)',
    accounts: 'accounts.zohocloud.ca',
    crm: 'crm.zohocloud.ca',
  },
  sa: { label: 'Saudi Arabia (zoho.sa)', accounts: 'accounts.zoho.sa', crm: 'crm.zoho.sa' },
  cn: {
    label: 'China (zoho.com.cn)',
    accounts: 'accounts.zoho.com.cn',
    crm: 'crm.zoho.com.cn',
  },
} as const;

export type ZohoCentre = keyof typeof ZOHO_CENTRES;
export const ZOHO_CENTRE_IDS = Object.keys(ZOHO_CENTRES) as [ZohoCentre, ...ZohoCentre[]];
