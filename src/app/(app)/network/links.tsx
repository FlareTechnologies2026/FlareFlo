import type { ContactLinks } from '@/lib/network';

/** The other founder's links. Both of them agreed to meet. */
export function Links({ links }: { links: ContactLinks }) {
  const style = 'font-semibold underline underline-offset-4';
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      <a href={links.bookingUrl} target="_blank" rel="noopener noreferrer" className={style}>
        Book a time
      </a>
      {links.linkedinUrl && (
        <a href={links.linkedinUrl} target="_blank" rel="noopener noreferrer" className={style}>
          LinkedIn
        </a>
      )}
    </p>
  );
}
