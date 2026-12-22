import { describe, expect, it } from 'vitest';
import signInLink from '../electron/sign-in-link.cjs';

const { mayBeSignedIn, openSignInLink, parseSignInLink } = signInLink;

const LINK = 'https://claude.ai/magic-link#0123abcd:dGVzdEBleGFtcGxlLmNvbQ==';
const safeLink = (url: string) =>
  `https://eur01.safelinks.protection.outlook.com/?url=${encodeURIComponent(url)}&data=05&reserved=0`;

class FakeContents {
  loads: string[] = [];
  constructor(
    private current: string,
    private error?: { code: string }
  ) {}
  getURL() {
    return this.current;
  }
  async loadURL(url: string) {
    this.loads.push(url);
    if (this.error) throw this.error;
    this.current = url;
  }
}

describe('parseSignInLink', () => {
  it('accepts claude.ai sign-in links', () => {
    expect(parseSignInLink(LINK)).toBe(LINK);
    expect(parseSignInLink(`  ${LINK}\r\n`)).toBe(LINK);
    const withQuery = 'https://claude.ai/magic-link?anon_id=1#token';
    expect(parseSignInLink(withQuery)).toBe(withQuery);
  });

  it('unwraps Outlook Safe Links and applies the same checks', () => {
    expect(parseSignInLink(safeLink(LINK))).toBe(LINK);
    expect(parseSignInLink(safeLink('https://evil.example/magic-link#t'))).toBeNull();
    expect(parseSignInLink('https://eur01.safelinks.protection.outlook.com/')).toBeNull();
    expect(
      parseSignInLink(`https://safelinks.protection.outlook.com.evil.example/?url=${encodeURIComponent(LINK)}`)
    ).toBeNull();
  });

  it('unwraps click-tracking links and applies the same checks', () => {
    const tracked = (target: string, host = 'click.mail.anthropic.com', marker = 'CL0') =>
      `https://${host}/${marker}/${target.replace(/\//g, '%2F').replace('#', '%23')}/1/0100-0000/sig=412`;
    expect(parseSignInLink(tracked(LINK))).toBe(LINK);
    expect(parseSignInLink(tracked(LINK, 'abc.r.us-east-1.awstrack.me', 'L0'))).toBe(LINK);
    expect(parseSignInLink(safeLink(tracked(LINK)))).toBe(LINK);
    expect(parseSignInLink(tracked('https://evil.example/magic-link#t'))).toBeNull();
    expect(parseSignInLink(tracked('https://claude.ai/logout#t'))).toBeNull();
    expect(parseSignInLink(tracked(LINK, 'click.mail.anthropic.com.evil.example'))).toBeNull();
    expect(parseSignInLink('https://click.mail.anthropic.com/CL0/%E0%A4%A/1/x')).toBeNull();
    // The original can't be read from this kind, so it can't be checked.
    expect(parseSignInLink('https://url1.mail.anthropic.com/ls/click?upn=abc')).toBeNull();
  });

  it.each([
    '',
    'hello',
    '123456',
    'http://claude.ai/magic-link#t',
    'https://claude.ai.evil.example/magic-link#t',
    'https://evil.example/claude.ai/magic-link#t',
    'https://claude.ai@evil.example/magic-link#t',
    'https://user:pass@claude.ai/magic-link#t',
    'https://claude.ai:8443/magic-link#t',
    'https://platform.claude.com/magic-link#t',
    'https://claude.ai/magic-link',
    'https://claude.ai/magic-link#',
    'https://claude.ai/magic-link/../logout#t',
    'https://claude.ai/login#t',
    'https://claude.ai/logout',
    'claude://claude.ai/magic-link#t',
    'javascript:alert(1)//https://claude.ai/magic-link#t',
    'file:///C:/magic-link#t',
    `Sign in: ${LINK}`,
    `https://claude.ai/magic-link#${'a'.repeat(9000)}`,
  ])('rejects %j', (text) => {
    expect(parseSignInLink(text)).toBeNull();
  });
});

describe('openSignInLink', () => {
  it('loads a valid link and nothing else', async () => {
    const contents = new FakeContents('https://claude.ai/login');
    expect(await openSignInLink(contents, LINK)).toBe('opened');
    expect(contents.loads).toEqual([LINK]);

    const untouched = new FakeContents('https://claude.ai/login');
    expect(await openSignInLink(untouched, 'https://evil.example/')).toBe('invalid');
    expect(untouched.loads).toEqual([]);

    const tracking = 'https://url1.mail.anthropic.com/ls/click?upn=abc';
    expect(await openSignInLink(untouched, tracking)).toBe('unreadable');
    expect(untouched.loads).toEqual([]);
  });

  it('leaves an earlier link page first, so a second link is really loaded', async () => {
    const contents = new FakeContents('https://claude.ai/magic-link#old');
    await openSignInLink(contents, LINK);
    expect(contents.loads).toEqual(['about:blank', LINK]);
  });

  it('tells a redirect from a page that did not load', async () => {
    const open = (code: string) =>
      openSignInLink(new FakeContents('https://claude.ai/login', { code }), LINK);
    expect(await open('ERR_ABORTED')).toBe('opened');
    expect(await open('ERR_INTERNET_DISCONNECTED')).toBe('failed');
  });
});

describe('mayBeSignedIn', () => {
  it('skips the sign-in steps and other sites, so no usage check is sent from them', () => {
    expect(mayBeSignedIn('https://claude.ai/new')).toBe(true);
    expect(mayBeSignedIn('https://claude.ai/')).toBe(true);
    expect(mayBeSignedIn('https://claude.ai/login?returnTo=%2F')).toBe(false);
    expect(mayBeSignedIn(LINK)).toBe(false);
    expect(mayBeSignedIn('https://accounts.google.com/')).toBe(false);
  });
});
