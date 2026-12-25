// Fetching addresses that visitors type in: only public hosts, checked again on every redirect.
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 128], ["::1", 128], ["64:ff9b::", 96], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) blocked.addSubnet(net, bits, "ipv6");

/** True for loopback, private, link-local, multicast and other addresses that are not on the public internet. */
export function isPrivateAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (!kind) return true;
  // BlockList also matches IPv4-mapped IPv6 addresses (::ffff:127.0.0.1) against the IPv4 rules.
  return blocked.check(ip, kind === 4 ? "ipv4" : "ipv6");
}

export type Resolver = (host: string) => Promise<string[]>;
const systemResolver: Resolver = async (host) => (await lookup(host, { all: true })).map((a) => a.address);

export async function assertPublicHost(hostname: string, resolve: Resolver = systemResolver) {
  const host = hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [host] : await resolve(host);
  if (!addresses.length || addresses.some(isPrivateAddress)) throw new Error("private addresses are not scanned");
}

/** Like fetch with redirect: "follow", but refuses to follow a redirect to a private address. */
export async function fetchPublic(url: string, init: RequestInit = {}, resolve?: Resolver, maxRedirects = 10): Promise<Response> {
  const signal = init.signal ?? AbortSignal.timeout(20_000);
  let current = url;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const u = new URL(current);
    if (!/^https?:$/.test(u.protocol)) throw new Error("only http(s) URLs");
    await assertPublicHost(u.hostname, resolve);
    const res = await fetch(current, { ...init, signal, redirect: "manual" });
    const next = res.headers.get("location");
    if (![301, 302, 303, 307, 308].includes(res.status) || !next) return res;
    await res.body?.cancel();
    current = new URL(next, current).toString();
  }
  throw new Error("too many redirects");
}
