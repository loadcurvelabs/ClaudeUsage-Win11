import { useId, type ReactNode } from 'react';

export const PUBLISHER_WEBSITE_URL = 'https://loadcurvelabs.com';

/**
 * Link to the publisher's website. In the desktop app it opens the default
 * browser through the main process instead of a new Electron window.
 */
export function PublisherLink({ children = 'Loadcurve Labs' }: { children?: ReactNode }) {
  return (
    <a
      href={PUBLISHER_WEBSITE_URL}
      target="_blank"
      rel="noreferrer"
      onClick={(event) => {
        if (window.claudeWidgetDesktop?.openWebsite) {
          event.preventDefault();
          window.claudeWidgetDesktop.openWebsite();
        }
      }}
      className="font-medium underline decoration-dotted underline-offset-2 hover:text-[var(--cw-text)]"
    >
      {children}
    </a>
  );
}

/** The Loadcurve Labs logo mark (small version, for sizes under about 40px). */
export function PublisherMark({ className = 'h-3.5 w-auto' }: { className?: string }) {
  const gradientId = `loadcurve-mark-${useId().replace(/:/g, '')}`;
  return (
    <svg viewBox="0 0 660 696" className={className} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gradientId} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="660" y2="696">
          <stop offset="0" stopColor="#50DC96" />
          <stop offset="0.45" stopColor="#3FD3A5" />
          <stop offset="1" stopColor="#0BB7CF" />
        </linearGradient>
      </defs>
      <rect x="0" y="0" width="62" height="696" fill={`url(#${gradientId})`} />
      <rect x="0" y="632" width="660" height="64" fill={`url(#${gradientId})`} />
      <path
        d="M35 643L138 385C152 345 168 318 192 318C224 318 232 433 276 433C330 433 405 55 460 55C520 55 580 270 628 368"
        fill="none"
        stroke={`url(#${gradientId})`}
        strokeWidth="52"
      />
      <circle cx="460" cy="55" r="66" fill={`url(#${gradientId})`} />
    </svg>
  );
}

/** "Made by Loadcurve Labs" credit with the logo mark, for the About sections. */
export function PublisherCredit({ children }: { children?: ReactNode }) {
  return (
    <span className="flex items-start gap-2">
      <PublisherMark className="mt-[2px] h-[14px] w-auto shrink-0" />
      <span>
        Made by <PublisherLink />, a trading name of Intelliwan Ltd.{children ? ' ' : ''}
        {children}
      </span>
    </span>
  );
}
