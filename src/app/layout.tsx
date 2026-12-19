import type { Metadata } from 'next';
import { Archivo } from 'next/font/google';
import { Toaster } from '@/components/ui/sonner';
import './globals.css';

const archivo = Archivo({ subsets: ['latin'], variable: '--font-archivo' });

export const metadata: Metadata = {
  title: { default: 'FlareFlo', template: '%s · FlareFlo' },
  description: 'Your sales team, built in. Find buyers and investors, and write to them your way.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={archivo.variable}>
      <body>
        {children}
        <Toaster />
      </body>
    </html>
  );
}
