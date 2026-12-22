const CLAUDE_ORIGIN = 'https://claude.ai';
const SIGN_IN_LINK_PATH = '/magic-link';
const MAX_LINK_LENGTH = 8192;
const MAX_WRAPPERS = 3;

function parseUrl(text) {
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

/**
 * Mail services and mail apps can wrap a link in one of their own that contains the original:
 * Outlook Safe Links in `url`, and Amazon SES click tracking (used on mail.anthropic.com) in the
 * path. Returns the original, or null when `url` isn't a wrapper. Nothing is requested.
 */
function unwrapLink(url) {
  if (url.protocol !== 'https:') return null;
  if (url.hostname.endsWith('.safelinks.protection.outlook.com')) {
    return parseUrl(url.searchParams.get('url') ?? '');
  }
  if (url.hostname.endsWith('.mail.anthropic.com') || url.hostname.endsWith('.awstrack.me')) {
    const [, marker, target] = url.pathname.split('/');
    if (!/^(CL|L)\d$/.test(marker) || !target) return null;
    try {
      return parseUrl(decodeURIComponent(target));
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Returns the address to open when `text` is a claude.ai email sign-in link, otherwise null.
 * The text is untrusted and the link is a credential: never log it, store it or show it.
 */
function parseSignInLink(text) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed || trimmed.length > MAX_LINK_LENGTH || /\s/.test(trimmed)) return null;

  let url = parseUrl(trimmed);
  for (let depth = 0; url && depth < MAX_WRAPPERS; depth += 1) {
    const inner = unwrapLink(url);
    if (!inner) break;
    url = inner;
  }
  if (!url || url.origin !== CLAUDE_ORIGIN || url.username || url.password) return null;
  if (url.pathname !== SIGN_IN_LINK_PATH) return null;
  // The one-time token is in the fragment, so a link without one can't sign anyone in.
  if (url.hash.length < 2) return null;
  return url.href;
}

function isAnthropicMailLink(text) {
  const url = parseUrl(String(text ?? '').trim());
  return url?.protocol === 'https:' && url.hostname.endsWith('.mail.anthropic.com');
}

function isSignInLinkPage(address) {
  const url = parseUrl(address);
  return url?.origin === CLAUDE_ORIGIN && url.pathname === SIGN_IN_LINK_PATH;
}

/** True for claude.ai pages other than the sign-in steps, where a session may exist. */
function mayBeSignedIn(address) {
  return (
    address.startsWith(`${CLAUDE_ORIGIN}/`) &&
    !address.includes('/login') &&
    !isSignInLinkPage(address)
  );
}

/**
 * Opens the copied email sign-in link in the sign-in window's own session.
 * Resolves to 'opened', 'invalid' (not a claude.ai sign-in link), 'unreadable' (a tracking link
 * from Anthropic's mail that hides where it goes) or 'failed' (page didn't load).
 */
async function openSignInLink(contents, text) {
  const link = parseSignInLink(text);
  if (!link) return isAnthropicMailLink(text) ? 'unreadable' : 'invalid';
  try {
    // Two links differ only in the fragment, which on its own would not reload the page.
    if (isSignInLinkPage(contents.getURL())) await contents.loadURL('about:blank');
    await contents.loadURL(link);
    return 'opened';
  } catch (err) {
    // The page redirecting straight away aborts the first load. Electron's error text contains
    // the link, so only the code is used.
    return err?.code === 'ERR_ABORTED' ? 'opened' : 'failed';
  }
}

module.exports = { mayBeSignedIn, openSignInLink, parseSignInLink };
