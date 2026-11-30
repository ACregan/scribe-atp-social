// Reads a public record straight from its owner's PDS, no sign-in needed.
//
// The DID, and so the DID document and the PDS it names, come from the
// request (any at:// URI a page asks about), so every fetch here goes
// through safeFetch: public hosts only, every redirect checked, a timeout
// and a body cap.

import { safeFetch } from './safeFetch.js';

type DidDoc = { id?: unknown; service?: Array<{ id: string; serviceEndpoint: unknown }> };

/** A PDS record or listing: far more than one record's JSON. */
const RECORD_MAX_BYTES = 5_000_000;
const TIMEOUT_MS = 10_000;

export async function fetchJson<T>(url: string | URL): Promise<T | null> {
  const { response } = await safeFetch(url, { timeoutMs: TIMEOUT_MS, maxBytes: RECORD_MAX_BYTES });
  if (!response.ok) return null;
  return (await response.json()) as T;
}

export async function resolvePds(did: string): Promise<string | null> {
  let url: string;
  if (did.startsWith('did:plc:')) {
    url = `https://plc.directory/${encodeURIComponent(did)}`;
  } else if (did.startsWith('did:web:')) {
    url = `https://${did.slice('did:web:'.length)}/.well-known/did.json`;
  } else {
    return null;
  }
  const doc = await fetchJson<DidDoc>(url);
  // A DID document speaks only for its own DID.
  if (!doc || doc.id !== did) return null;
  const endpoint = doc.service?.find((s) => s.id === '#atproto_pds')?.serviceEndpoint;
  return typeof endpoint === 'string' ? endpoint.replace(/\/$/, '') : null;
}

export async function fetchAtRecord(
  atUri: string,
): Promise<{ cid: string; value: Record<string, unknown> } | null> {
  try {
    const match = atUri.match(/^at:\/\/([^/]+)\/([^/]+)\/(.+)$/);
    if (!match) return null;
    const [, did, collection, rkey] = match;

    const pds = await resolvePds(did);
    if (!pds) return null;

    const url = new URL(`${pds}/xrpc/com.atproto.repo.getRecord`);
    url.searchParams.set('repo', did);
    url.searchParams.set('collection', collection);
    url.searchParams.set('rkey', rkey);
    const data = await fetchJson<{ cid?: string; value?: Record<string, unknown> }>(url);
    if (!data?.cid) return null;
    return { cid: data.cid, value: data.value ?? {} };
  } catch {
    return null;
  }
}
