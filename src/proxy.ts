import { NextResponse, type NextRequest } from 'next/server';
import { ZOHO_CENTRES } from '@/lib/zoho';

/** Pages where our "Connect" and "Sign in" forms can end up. */
const FORM_TARGETS = [
  'https://accounts.google.com',
  ...Object.values(ZOHO_CENTRES).map(({ accounts }) => `https://${accounts}`),
];

/** Only scripts with this request's nonce run, so text someone injects can never run as code. */
function contentSecurityPolicy(nonce: string) {
  const dev = process.env.NODE_ENV !== 'production';
  const tests = [process.env.GOOGLE_BASE_URL, process.env.ZOHO_BASE_URL].filter(Boolean);
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    // Radix and Sonner set styles from code. next/font serves Google Fonts from our own server.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    `connect-src 'self'${dev ? ' ws:' : ''}`,
    `form-action 'self' ${[...FORM_TARGETS, ...tests].join(' ')}`,
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/** Runs before every page. Gives the request an id for the log, and the page its policy. */
export function proxy(request: NextRequest) {
  const policy = contentSecurityPolicy(btoa(crypto.randomUUID()));
  const headers = new Headers(request.headers);
  headers.set('content-security-policy', policy); // Next.js reads the nonce from here
  if (!headers.get('x-request-id')) headers.set('x-request-id', crypto.randomUUID());
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('content-security-policy', policy);
  return response;
}

export const config = {
  // Not for /api: a proxy would cut uploads off at 10 MB. next.config.ts sets headers for those.
  matcher: ['/((?!api/|_next/static|_next/image|favicon.ico).*)'],
};
