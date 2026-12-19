export function Logo() {
  return (
    <span className="flex items-center gap-2.5">
      <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true" className="shrink-0">
        <rect width="32" height="32" rx="6" fill="#e4002b" />
        <path
          d="M7 19c3-6 6 2 9-4s6 2 9-4"
          fill="none"
          stroke="#fff"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
        <circle cx="25" cy="11" r="2.2" fill="#fff" />
      </svg>
      <span className="leading-none">
        <b className="block text-xl font-extrabold tracking-tight">FlareFlo</b>
        <small className="text-muted-foreground mt-0.5 hidden text-xs md:block">
          Your sales team, built in
        </small>
      </span>
    </span>
  );
}
