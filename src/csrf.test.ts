import { describe, it, expect, vi, beforeEach } from 'vitest';

// Cross-site request forgery (SDK security audit 2026-11-30): a write must
// come from a confirm page this service served, never from another website.

const createRecord = vi.fn(async (_a: unknown) => ({ data: { uri: 'at://x', cid: 'c' } }));
const deleteRecord = vi.fn(async (_a: unknown) => ({}));
let following = false;

vi.mock('./oauth.js', () => ({
  oauthClient: { restore: vi.fn(async () => ({ sub: 'did:plc:reader' })) },
}));
vi.mock('@atproto/api', () => ({
  Agent: class {
    com = {
      atproto: {
        repo: {
          describeRepo: async () => ({ data: { handle: 'reader.test' } }),
          listRecords: async () => ({
            data: {
              records: following
                ? [{ uri: 'at://did:plc:reader/site.standard.graph.subscription/s1', value: { publication: PUB } }]
                : [],
              cursor: undefined,
            },
          }),
          createRecord,
          deleteRecord,
        },
      },
    };
    uploadBlob = vi.fn();
  },
}));

const { app } = await import('./app.js');
const { sessionStore } = await import('./db.js');
const { signSessionId, formToken } = await import('./session.js');

const DOC = 'at://did:plc:author/site.standard.document/d1';
const PUB = 'at://did:plc:author/site.standard.publication/p1';
// The Reader passes the website check for every Publication, without a fetch.
const ORIGIN = 'https://reader.skyscribe.app';
const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };

let sessionId = '';
let cookie = '';

beforeEach(async () => {
  createRecord.mockClear();
  deleteRecord.mockClear();
  following = false;
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
  sessionId = await sessionStore.create('did:plc:reader');
  cookie = `scribe_session=${signSessionId(sessionId)}`;
});

function post(path: string, body: Record<string, string>, headers: Record<string, string> = {}) {
  return app.request(path, {
    method: 'POST',
    headers: { ...FORM, Cookie: cookie, ...headers },
    body: new URLSearchParams(body).toString(),
  });
}

const writes = () => createRecord.mock.calls.length + deleteRecord.mock.calls.length;

const CASES: Array<{ path: string; body: Record<string, string>; get: string; setup?: () => void }> = [
  {
    path: '/share',
    body: { document: DOC, publication: PUB, canonicalUrl: 'https://example.com/a', text: 'Hello', origin: ORIGIN },
    get: `/share?document=${encodeURIComponent(DOC)}&publication=${encodeURIComponent(PUB)}&canonicalUrl=${encodeURIComponent('https://example.com/a')}&title=T&origin=${encodeURIComponent(ORIGIN)}`,
  },
  {
    path: '/recommend',
    body: { document: DOC, origin: ORIGIN },
    get: `/recommend?document=${encodeURIComponent(DOC)}&title=T&origin=${encodeURIComponent(ORIGIN)}`,
  },
  {
    path: '/follow',
    body: { publication: PUB, origin: ORIGIN },
    get: `/follow?publication=${encodeURIComponent(PUB)}&title=T&origin=${encodeURIComponent(ORIGIN)}`,
  },
  {
    path: '/unfollow',
    body: { publication: PUB, origin: ORIGIN },
    get: `/unfollow?publication=${encodeURIComponent(PUB)}&title=T&origin=${encodeURIComponent(ORIGIN)}`,
    setup: () => {
      following = true;
    },
  },
];

describe.each(CASES)('POST $path', ({ path, body, get, setup }) => {
  beforeEach(() => setup?.());

  it('refuses a cross-site POST, even with a valid form token', async () => {
    const res = await post(path, { ...body, csrf: formToken(sessionId) }, { 'Sec-Fetch-Site': 'cross-site', Origin: 'https://attacker.invalid' });
    expect(res.status).toBe(403);
    expect(writes()).toBe(0);
  });

  it('refuses a POST without the form token (browsers that send no Sec-Fetch-Site)', async () => {
    const res = await post(path, body);
    expect(res.status).toBe(403);
    expect(writes()).toBe(0);
  });

  it("refuses another session's form token", async () => {
    const other = await sessionStore.create('did:plc:someone-else');
    const res = await post(path, { ...body, csrf: formToken(other) }, { 'Sec-Fetch-Site': 'same-origin' });
    expect(res.status).toBe(403);
    expect(writes()).toBe(0);
  });

  it('writes when the reader confirms on the page this service served', async () => {
    const page = await (await app.request(get, { headers: { Cookie: cookie } })).text();
    const csrf = page.match(/name="csrf" value="([^"]+)"/)?.[1];
    expect(csrf).toBe(formToken(sessionId));
    const res = await post(path, { ...body, csrf: csrf! }, { 'Sec-Fetch-Site': 'same-origin' });
    expect(res.status).toBe(200);
    expect(writes()).toBe(1);
  });
});

describe('quick share', () => {
  it('is ignored: the compose step shows and nothing submits itself', async () => {
    const res = await app.request(`${CASES[0].get}&quick=1`, { headers: { Cookie: cookie } });
    const html = await res.text();
    expect(html).toContain('Share to Bluesky');
    expect(html).not.toContain('submit()');
    expect(writes()).toBe(0);
  });
});

describe('framing', () => {
  it('no page can be framed by another site', async () => {
    const res = await app.request(CASES[1].get, { headers: { Cookie: cookie } });
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
  });
});

describe('POST /initiate', () => {
  it('refuses a cross-site sign-in (login CSRF)', async () => {
    const res = await app.request('/initiate', {
      method: 'POST',
      headers: { ...FORM, 'Sec-Fetch-Site': 'cross-site' },
      body: new URLSearchParams({ handle: 'someone.test', action: 'recommend', uri: DOC, origin: ORIGIN }).toString(),
    });
    expect(res.status).toBe(403);
  });
});

describe('share thumbnail (SDK audit, deferred unit)', () => {
  it("never fetches a Document's splash image from an internal address, and still posts", async () => {
    const fetch = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.host === 'plc.directory') {
        return Response.json({ id: decodeURIComponent(url.pathname.slice(1)), service: [{ id: '#atproto_pds', serviceEndpoint: 'https://pds.example' }] });
      }
      if (url.pathname.endsWith('/com.atproto.repo.getRecord')) {
        return Response.json({ cid: 'c', value: { title: 'T', splashImageUrl: 'http://169.254.169.254/latest/meta-data/' } });
      }
      return new Response('secret', { headers: { 'content-type': 'image/png' } });
    });
    vi.stubGlobal('fetch', fetch);
    const page = await (await app.request(CASES[0].get, { headers: { Cookie: cookie } })).text();
    const csrf = page.match(/name="csrf" value="([^"]+)"/)![1];

    const res = await post('/share', { ...CASES[0].body, csrf }, { 'Sec-Fetch-Site': 'same-origin' });

    expect(res.status).toBe(200);
    expect(createRecord).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls.map(([u]) => String(u))).not.toContainEqual(expect.stringContaining('169.254'));
  });
});
