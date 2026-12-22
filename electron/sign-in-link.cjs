const CLAUDE_ORIGIN = 'https://claude.ai';
const SIGN_IN_LINK_PATH = '/magic-link';
const MAX_LINK_LENGTH = 4096;

function parseUrl(text) {
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

/** Outlook's Safe Links wraps the address in one of its own; the original is in `url`. */
function unwrapSafeLink(url) {
  const isSafeLink =
    url.protocol === 'https:' && url.hostname.endsWith('.safelinks.protection.outlook.com');
  return isSafeLink ? parseUrl(url.searchParams.get('url') ?? '') : url;
}

/**
 * Returns the address to open when `text` is a claude.ai email sign-in link, otherwise null.
 * The text is untrusted and the link is a credential: never log it, store it or show it.
 */
function parseSignInLink(text) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed || trimmed.length > MAX_LINK_LENGTH || /\s/.test(trimmed)) return null;

  const outer = parseUrl(trimmed);
  const url = outer && unwrapSafeLink(outer);
  if (!url || url.origin !== CLAUDE_ORIGIN || url.username || url.password) return null;
  if (url.pathname !== SIGN_IN_LINK_PATH) return null;
  // The one-time token is in the fragment, so a link without one can't sign anyone in.
  if (url.hash.length < 2) return null;
  return url.href;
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
 * Resolves to 'opened', 'invalid' (not a claude.ai sign-in link) or 'failed' (page didn't load).
 */
async function openSignInLink(contents, text) {
  const link = parseSignInLink(text);
  if (!link) return 'invalid';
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
