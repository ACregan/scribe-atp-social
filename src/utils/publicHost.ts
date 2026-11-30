import dns from "node:dns/promises";
import net from "node:net";

// Copied from skyscribe-app app/services/publicHost.server.ts: change both.
// Is this address, or a hostname's addresses, somewhere on the public
// internet? safeFetch.ts asks before every server-side fetch of a
// URL a user or a record supplied, including a PDS
// endpoint from a DID document. Asked again on every fetch, including
// after each redirect: a hostname that resolved to a public address
// yesterday can point inward tomorrow.

// net.BlockList reads an address however it's spelled, and checks an
// IPv4-mapped IPv6 one (::ffff:7f00:1) against the IPv4 rules.
const notPublic = new net.BlockList();
for (const [base, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15], // benchmarking
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, and broadcast
] as const) {
  notPublic.addSubnet(base, bits, "ipv4");
}
for (const [base, bits] of [
  ["::", 96], // unspecified, loopback and IPv4-compatible
  ["64:ff9b::", 96], // NAT64
  ["64:ff9b:1::", 48], // NAT64, local use
  ["fc00::", 7], // unique local (Fly's private network)
  ["fe80::", 10], // link-local
  ["fec0::", 10], // site-local
  ["ff00::", 8], // multicast
] as const) {
  notPublic.addSubnet(base, bits, "ipv6");
}

/** True when the hostname is localhost, or is (or resolves to) an address
 * that isn't on the public internet. A hostname that doesn't resolve
 * counts as not public. Takes a URL's hostname, IPv6 brackets and all. */
export async function isPrivateHost(hostname: string): Promise<boolean> {
  if (hostname === "localhost" || hostname.endsWith(".localhost")) return true;
  const bare = hostname.replace(/^\[|\]$/g, "");
  let addresses: string[];
  if (net.isIP(bare)) {
    addresses = [bare];
  } else {
    try {
      addresses = (await dns.lookup(bare, { all: true })).map((r) => r.address);
    } catch {
      return true;
    }
  }
  return addresses.some((address) =>
    notPublic.check(address, net.isIPv6(address) ? "ipv6" : "ipv4"),
  );
}
