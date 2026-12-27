import { lookup as dnsLookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import { isIP, BlockList } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import type { Readable } from "node:stream";

/** Fetches URLs that a model or a web page chose. The address is checked at connect
 *  time, inside the socket's own DNS lookup, so a name cannot pass the check and then
 *  resolve somewhere private. Redirects are followed by hand and re-checked. */

const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, bits, "ipv4");

const publicV6 = new BlockList();
publicV6.addSubnet("2000::", 3, "ipv6");
const embeddedV4 = new BlockList(); // 6to4 and Teredo can smuggle private IPv4
embeddedV4.addSubnet("2002::", 16, "ipv6");
embeddedV4.addSubnet("2001::", 32, "ipv6");

export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return !blocked.check(ip, "ipv4");
  if (family === 6) return publicV6.check(ip, "ipv6") && !embeddedV4.check(ip, "ipv6");
  return false;
}

export class UnsafeUrlError extends Error {}

export function assertSafeUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new UnsafeUrlError("not a valid URL");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new UnsafeUrlError("only http and https are allowed");
  if (u.username || u.password) throw new UnsafeUrlError("credentials in URLs are not allowed");
  if (u.port && u.port !== "80" && u.port !== "443") throw new UnsafeUrlError("only standard ports are allowed");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && !isPublicAddress(host)) throw new UnsafeUrlError("address is not public");
  if (!isIP(host) && !host.includes(".")) throw new UnsafeUrlError("host is not public");
  return u;
}

export type SafeResponse = { status: number; url: string; headers: Record<string, string>; body: string };
type Options = { method?: "GET" | "POST"; body?: string; headers?: Record<string, string>; timeoutMs?: number; maxBytes?: number; maxRedirects?: number };

export async function safeFetch(raw: string, opts: Options = {}): Promise<SafeResponse> {
  const deadline = AbortSignal.timeout(opts.timeoutMs ?? 15_000);
  let target = assertSafeUrl(raw);
  const cookies = new Map<string, string>(); // some docs sites loop until a cookie sticks
  for (let hop = 0; ; hop++) {
    const res = await once(target, opts, deadline, [...cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    const location = res.headers.location;
    if (res.status >= 300 && res.status < 400 && location) {
      if (opts.maxRedirects === 0) return res;
      if (hop >= (opts.maxRedirects ?? 6)) throw new Error("too many redirects");
      const next = assertSafeUrl(new URL(location, target).href);
      if (next.host !== target.host) cookies.clear();
      for (const c of res.setCookie) {
        const pair = c.split(";")[0];
        const i = pair.indexOf("=");
        if (i > 0) cookies.set(pair.slice(0, i), pair.slice(i + 1));
      }
      target = next;
      continue;
    }
    return res;
  }
}

function once(u: URL, opts: Options, signal: AbortSignal, cookie: string): Promise<SafeResponse & { setCookie: string[] }> {
  const max = opts.maxBytes ?? 4_000_000;
  return new Promise((resolve, reject) => {
    const req = (u.protocol === "https:" ? https : http).request(
      u,
      {
        method: opts.method ?? "GET",
        signal,
        headers: {
          "user-agent": "Mozilla/5.0 (compatible; OAuthGuideVerifier/1.0)",
          accept: "text/html,application/json,text/markdown;q=0.9,*/*;q=0.8",
          "accept-language": "en-US,en;q=0.9",
          "accept-encoding": "gzip, deflate, br",
          ...(cookie ? { cookie } : {}),
          ...(opts.body ? { "content-length": Buffer.byteLength(opts.body).toString() } : {}),
          ...opts.headers,
        },
        lookup: (host, options, cb) =>
          dnsLookup(host, { ...options, all: true }, (err, list) => {
            if (err) return cb(err, "", 4);
            const bad = list.find((a) => !isPublicAddress(a.address));
            if (bad || !list.length) return cb(new UnsafeUrlError("address is not public"), "", 4);
            if (options.all) return (cb as unknown as (e: null, l: typeof list) => void)(null, list);
            cb(null, list[0].address, list[0].family);
          }),
      },
      (res) => {
        const enc = res.headers["content-encoding"];
        let stream: Readable = res;
        if (enc === "gzip") stream = res.pipe(createGunzip());
        else if (enc === "deflate") stream = res.pipe(createInflate());
        else if (enc === "br") stream = res.pipe(createBrotliDecompress());
        res.on("error", reject);
        const chunks: Buffer[] = [];
        let size = 0;
        const done = () =>
          resolve({
            status: res.statusCode ?? 0,
            url: u.href,
            headers: Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k, String(v)])),
            setCookie: res.headers["set-cookie"] ?? [],
            body: Buffer.concat(chunks).toString("utf8"),
          });
        stream.on("data", (c: Buffer) => {
          size += c.length;
          if (size > max) {
            done();
            req.destroy();
          } else chunks.push(c);
        });
        stream.on("end", done);
        stream.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end(opts.body);
  });
}
