import type { ReactNode } from 'react';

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
