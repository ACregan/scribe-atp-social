import { describe, it, expect, vi, afterEach } from 'vitest';
import { fetchAtRecord, resolvePds } from './atRecord.js';
import { safeFetch } from './safeFetch.js';

// The real module: test/setup.ts swaps in a DNS-free stand-in for the
// other tests.
const { isPrivateHost } = await vi.importActual<typeof import('./publicHost.js')>('./publicHost.js');

afterEach(() => vi.unstubAllGlobals());

describe('isPrivateHost', () => {
  for (const host of ['localhost', '127.0.0.1', '10.1.2.3', '169.254.169.254', '[::1]', '[fdaa::3]', '[::ffff:7f00:1]']) {
    it(`treats ${host} as not public`, async () => {
      expect(await isPrivateHost(host)).toBe(true);
    });
  }
  it('treats a public address as public', async () => {
    expect(await isPrivateHost('1.1.1.1')).toBe(false);
  });
});

describe('safeFetch', () => {
  it('refuses an internal address without fetching it', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(safeFetch('http://169.254.169.254/latest/meta-data/', { timeoutMs: 1000, maxBytes: 100 })).rejects.toThrow(/Not a public address/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses a redirect to an internal address', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 302, headers: { Location: 'http://127.0.0.1:8080/' } }));
    vi.stubGlobal('fetch', fetch);
    await expect(safeFetch('https://images.example/a.webp', { timeoutMs: 1000, maxBytes: 100 })).rejects.toThrow(/Not a public address/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('refuses a body over the cap', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x'.repeat(200))));
    const { response } = await safeFetch('https://images.example/a.webp', { timeoutMs: 1000, maxBytes: 100 });
    await expect(response.arrayBuffer()).rejects.toThrow(/over 100 bytes/);
  });
});

describe('resolvePds', () => {
  it("refuses a DID document that isn't for the DID asked about", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ id: 'did:plc:someone-else', service: [{ id: '#atproto_pds', serviceEndpoint: 'https://pds.example' }] })),
    );
    expect(await resolvePds('did:plc:asked')).toBeNull();
  });

  it('never fetches a record from a PDS on an internal address', async () => {
    const fetch = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.host === 'plc.directory') {
        return Response.json({ id: 'did:plc:a', service: [{ id: '#atproto_pds', serviceEndpoint: 'http://10.0.0.5:3000' }] });
      }
      return Response.json({ cid: 'c', value: {} });
    });
    vi.stubGlobal('fetch', fetch);
    expect(await fetchAtRecord('at://did:plc:a/site.standard.document/d1')).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
