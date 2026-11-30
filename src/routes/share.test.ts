import { describe, it, expect, afterEach, vi } from 'vitest';
import { app } from '../app.js';
import { clearWebsiteCheckCache } from '../websiteCheck.js';

const DOC = 'at://did:plc:author/site.standard.document/doc1';
const PUB = 'at://did:plc:author/site.standard.publication/pub1';

// The Publication's url is example.com, so a popup from it passes the
// website check.
function stubPublication() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.host === 'plc.directory') {
        return Response.json({ id: decodeURIComponent(url.pathname.slice(1)), service: [{ id: '#atproto_pds', serviceEndpoint: 'https://pds.example' }] });
      }
      return Response.json({ cid: 'cid', value: { url: 'https://example.com' } });
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  clearWebsiteCheckCache();
});

describe('GET /share', () => {
  const url = (extra = '') =>
    `/share?document=${encodeURIComponent(DOC)}&publication=${encodeURIComponent(PUB)}&origin=${encodeURIComponent('https://example.com')}&title=Hi${extra}`;

  it('ignores quick=1: the sign-in form carries no quick field', async () => {
    stubPublication();
    const html = await (await app.request(url('&quick=1'))).text();
    expect(html).toContain('action="/initiate"');
    expect(html).not.toContain('name="quick"');
  });
});

describe('shareConfirmPage', async () => {
  const { shareConfirmPage } = await import('../views.js');
  const page = String(
    shareConfirmPage({
      handle: 'reader.bsky.social',
      documentUri: DOC,
      publicationUri: PUB,
      canonicalUrl: 'https://example.com/a',
      defaultText: 'Hi https://example.com/a',
      origin: 'https://example.com',
      csrf: 'form-token',
    }),
  );

  it('waits for the reader, with the default text and the form token', () => {
    expect(page).not.toContain('submit()');
    expect(page).toContain('Hi https://example.com/a');
    expect(page).toContain('name="csrf" value="form-token"');
  });
});
