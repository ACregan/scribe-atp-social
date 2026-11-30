// Copied from skyscribe-app app/services/safeFetch.server.ts: change both.
import { isPrivateHost } from "./publicHost.js";

// The one way to fetch, from the server, a URL that a user or a record
// supplied: a cover image, a logo, a pasted web page, a Publication
// verification file, or anything on another account's PDS. http(s) only,
// public hosts only, redirects followed by hand so every hop is checked,
// one timeout for the whole exchange (the body too), and a cap on how much
// body can be read. Fixed hosts of our own choosing don't need it.

const MAX_REDIRECTS = 5;
/** Far more than one PDS record's JSON: a PDS caps a record near 1MB. */
export const PDS_RECORD_MAX_BYTES = 5_000_000;

/** Not an http(s) URL, or not on the public internet. */
export class UnsafeUrlError extends Error {}
export class BodyTooLargeError extends Error {}

export type SafeFetchOptions = {
  timeoutMs: number;
  /** Most bytes of body that can be read. */
  maxBytes: number;
  /** What a longer body does: fails as it's read (the default), or ends
   * at the cap, for a reader that only wants the start. */
  overLimit?: "error" | "truncate";
  headers?: Record<string, string>;
};

async function checkedUrl(raw: string | URL, base?: URL): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    throw new UnsafeUrlError(`Not a URL: ${raw}`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new UnsafeUrlError(`Not an http(s) URL: ${url.href}`);
  }
  if (await isPrivateHost(url.hostname)) {
    throw new UnsafeUrlError(`Not a public address: ${url.hostname}`);
  }
  return url;
}

function capped(
  response: Response,
  maxBytes: number,
  overLimit: "error" | "truncate",
): Response {
  if (!response.body) return response;
  // No Response can be built with such a status: leave the body unread.
  if (response.status > 599) {
    void response.body.cancel().catch(() => {});
    return response;
  }
  const reader = response.body.getReader();
  const declared = Number(response.headers.get("content-length"));
  let total = 0;
  const tooLarge = () =>
    new BodyTooLargeError(`Response body is over ${maxBytes} bytes`);
  const stop = () => reader.cancel().catch(() => {});
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (overLimit === "error" && declared > maxBytes) {
        await stop();
        return controller.error(tooLarge());
      }
      const { done, value } = await reader.read();
      if (done) return controller.close();
      const room = maxBytes - total;
      total += value.byteLength;
      const fits =
        overLimit === "truncate"
          ? value.byteLength < room
          : value.byteLength <= room;
      if (fits) return controller.enqueue(value);
      await stop();
      if (overLimit === "error") return controller.error(tooLarge());
      controller.enqueue(value.subarray(0, room));
      controller.close();
    },
    cancel: stop,
  });
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

/**
 * Fetches `startUrl`, answering with the final response and the URL it
 * came from. A redirect that names no Location is a final response.
 * Throws UnsafeUrlError for a URL (or redirect) it won't fetch, and
 * whatever fetch throws for a network failure or timeout.
 */
export async function safeFetch(
  startUrl: string | URL,
  { timeoutMs, maxBytes, overLimit = "error", headers }: SafeFetchOptions,
): Promise<{ response: Response; url: URL }> {
  const signal = AbortSignal.timeout(timeoutMs);
  let url = await checkedUrl(startUrl);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await fetch(url, {
      redirect: "manual",
      signal,
      headers,
    });
    const location = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || !location) {
      return { response: capped(response, maxBytes, overLimit), url };
    }
    await response.body?.cancel().catch(() => {});
    url = await checkedUrl(location, url);
  }
  throw new Error(`Too many redirects from ${startUrl}`);
}
