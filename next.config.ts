import type { NextConfig } from 'next';

const everywhere = [
  // Browsers ignore this one on http, so it does no harm on localhost.
  { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
];

const config: NextConfig = {
  turbopack: { root: import.meta.dirname },
  poweredByHeader: false,
  serverExternalPackages: [
    'mongoose',
    'mongodb',
    'agenda',
    '@agendajs/mongo-backend',
    'pdfjs-dist',
    'pino',
    '@sentry/node',
  ],
  // Pages get their Content-Security-Policy in src/proxy.ts, because each one needs its own nonce.
  headers: async () => [
    { source: '/:path*', headers: everywhere },
    {
      source: '/api/:path*',
      headers: [
        {
          key: 'Content-Security-Policy',
          value: "default-src 'none'; frame-ancestors 'none'; form-action 'none'",
        },
      ],
    },
  ],
};

export default config;
