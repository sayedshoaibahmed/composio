import { decodeHTML } from "entities";
import type { Claim, Draft, Probe, Verification } from "./schema";
import { safeFetch, UnsafeUrlError, type SafeResponse } from "./safe-fetch";

/** Marks a place where words on either side do not belong together: table cells, list
 *  items, paragraphs, sentences. Without it, "Audit: no" next to "Review required"
 *  would confirm the quote "no review required". */
const BREAK = "\u2016";
const INLINE = new Set(["a", "abbr", "b", "bdi", "big", "cite", "code", "em", "font", "i", "ins", "kbd", "label", "mark", "s", "samp", "small", "span", "strong", "sub", "sup", "tt", "u", "var", "wbr"]);
const SKIPPED = new Set(["style", "svg", "template"]);

/** Letters and digits only, so markup, punctuation and curly quotes cannot cause a miss. */
export function normalize(s: string) {
  return decodeHTML(decodeHTML(s))
    .normalize("NFKC")
    .replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, "")
    .toLowerCase()
    .replace(/[.!?](?=\s|$)/g, BREAK)
    .replace(/[^\p{L}\p{N}\u2016]+/gu, " ")
    .replace(/[ \u2016]*\u2016[ \u2016]*/g, ` ${BREAK} `)
    .trim();
}

/** One forward pass, so a hostile page cannot make it slow. Script text is returned apart. */
export function readHtml(html: string): { text: string; scripts: string } {
  const lower = html.toLowerCase();
  const text: string[] = [];
  const scripts: string[] = [];
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt < 0) {
      text.push(html.slice(i));
      break;
    }
    text.push(html.slice(i, lt));
    if (lower.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    if (!/[a-z/!?]/.test(lower[lt + 1] ?? "")) {
      text.push("<");
      i = lt + 1;
      continue;
    }
    // Find the end of the tag, stepping over quoted attribute values.
    let gt = lt + 1;
    let quote = "";
    for (; gt < html.length; gt++) {
      const ch = html[gt];
      if (quote) quote = ch === quote ? "" : quote;
      else if ((ch === '"' || ch === "'") && html[gt - 1] === "=") quote = ch;
      else if (ch === ">") break;
    }
    const name = /^\/?([a-z][a-z0-9-]*)/.exec(lower.slice(lt + 1, lt + 40))?.[1] ?? "";
    i = gt + 1;
    if (lower[lt + 1] !== "/" && (name === "script" || SKIPPED.has(name)) && html[gt - 1] !== "/") {
      const close = lower.indexOf(`</${name}`, i);
      const stop = close < 0 ? html.length : close;
      if (name === "script") scripts.push(html.slice(i, stop));
      i = stop;
      continue;
    }
    if (name === "br") text.push(" ");
    else if (!INLINE.has(name)) text.push(` ${BREAK} `);
  }
  return { text: text.join(""), scripts: scripts.join("\n") };
}

/** Many docs sites ship their text as JSON inside a script tag. */
function scriptText(js: string) {
  const plain = js
    .replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/(\\n){2,}/g, ` ${BREAK} `)
    .replace(/\\[nrt]/g, " ")
    .replace(/(^|[^\\])"/g, `$1 ${BREAK} `)
    .replace(/\\(["'/])/g, "$1");
  return readHtml(plain).text;
}

function readPage(body: string) {
  if (/<(html|head|body|main|div|p|script)\b/i.test(body.slice(0, 5000))) {
    const { text, scripts } = readHtml(body);
    return { visible: normalize(text), hidden: () => normalize(scriptText(scripts)), hasScript: scripts.length > 0 };
  }
  // Markdown or plain text: blank lines, table cells and list items separate words.
  return { visible: normalize(body.replace(/\n\s*\n|\||\n\s*[-*#]\s/g, ` ${BREAK} `)), hidden: () => "", hasScript: false };
}

/** The page as an agent should read it: the same text the quote check sees, plus links. */
export function readableText(body: string, base: string): { text: string; links: string[] } {
  const isHtml = /<(html|head|body|main|div|p|script)\b/i.test(body.slice(0, 5000));
  if (!isHtml) return { text: body, links: [] };
  const { text, scripts } = readHtml(body);
  const tidy = (s: string) => decodeHTML(s).replace(/[^\S\n]+/g, " ").replace(/\s*\u2016[\s\u2016]*/g, "\n").trim();
  let out = tidy(text);
  if (out.length < 500) out = `${out}\n${tidy(scriptText(scripts))}`.trim();
  const links = new Set<string>();
  for (const m of body.matchAll(/<a\s[^>]{0,300}?href=["']([^"'\s>]{1,300})["']/gi)) {
    try {
      const u = new URL(decodeHTML(m[1]), base);
      u.hash = "";
      if (/^https?:$/.test(u.protocol)) links.add(u.href);
    } catch {}
  }
  return { text: out, links: [...links] };
}

const trimBreaks = (q: string) => q.replace(/^[ \u2016]+|[ \u2016]+$/g, "");

export function containsQuote(body: string, quote: string) {
  const q = trimBreaks(normalize(quote));
  if (q.split(" ").filter((w) => w !== BREAK).length < 4) return false;
  const page = readPage(body);
  return ` ${page.visible} `.includes(` ${q} `) || ` ${page.hidden()} `.includes(` ${q} `);
}

/** A search page repeats whatever its address asks for, which proves nothing. */
export function quoteInUrl(url: string, quote: string) {
  let u = url;
  try {
    u = decodeURIComponent(url.replace(/\+/g, " "));
  } catch {}
  return normalize(u).includes(trimBreaks(normalize(quote)));
}

function needsJavaScript(body: string) {
  const { visible, hasScript } = readPage(body);
  if (!hasScript) return false;
  return visible.length < 300 || (visible.length < 1500 && /(enable|requires?|turn on) javascript|javascript (is|must be)|id="?(root|app|__next|__nuxt|auraLoadingBox)\b/i.test(body));
}

export type Fetcher = typeof safeFetch;

/** One retry for answers that are about the moment, not the page. */
async function fetchPage(url: string, fetcher: Fetcher, pauseMs: number): Promise<SafeResponse | Error> {
  const once = () => fetcher(url, { timeoutMs: 12_000 }).catch((e): Error => (e instanceof Error ? e : new Error(String(e))));
  const first = await once();
  const passing = first instanceof Error ? !(first instanceof UnsafeUrlError) : first.status === 429 || first.status >= 500;
  if (!passing) return first;
  await new Promise((r) => setTimeout(r, pauseMs));
  return once();
}

export async function verifyClaims(claims: Claim[], fetcher: Fetcher = safeFetch, pauseMs = 5000): Promise<Verification["claims"]> {
  const pages = new Map<string, Promise<SafeResponse | Error>>();
  const get = (raw: string) => {
    const url = raw.split("#")[0];
    if (!pages.has(url)) pages.set(url, fetchPage(url, fetcher, pauseMs));
    return pages.get(url)!;
  };
  const entries = await Promise.all(
    claims.map(async (c): Promise<[string, Verification["claims"][string]]> => {
      if (c.basis === "inferred") return [c.id, { result: "inferred", detail: "The agent's judgement, not a provider statement." }];
      if (!c.sourceUrl || !c.quote) return [c.id, { result: "quote_missing", detail: "No source or quote was given." }];
      const page = await get(c.sourceUrl);
      if (page instanceof Error) return [c.id, { result: "unreachable", detail: page instanceof UnsafeUrlError ? "The link was refused as unsafe." : "The page did not load for our checker." }];
      if (page.status >= 400) return [c.id, { result: "unreachable", detail: `The page answered HTTP ${page.status} to our checker.` }];
      if (quoteInUrl(page.url, c.quote)) return [c.id, { result: "quote_missing", detail: "The words come from the link itself, so the page proves nothing." }];
      if (containsQuote(page.body, c.quote)) return [c.id, { result: "confirmed", detail: "The quoted words are on the cited page." }];
      return needsJavaScript(page.body)
        ? [c.id, { result: "unreachable", detail: "The page builds its text with JavaScript, so our checker cannot read it." }]
        : [c.id, { result: "quote_missing", detail: "The page loaded but the quoted words were not found." }];
    }),
  );
  return Object.fromEntries(entries);
}

const DUMMY = "oauth-guide-check-not-a-real-client";

/** Harmless requests any browser could make: no account, no registration, fake client id. */
export async function probe(d: Draft, fetcher: Fetcher = safeFetch): Promise<Probe[]> {
  if (d.oauthSupport !== "yes") return [];
  const { portalUrl, authorizeUrl, tokenUrl } = d.technical;
  const jobs: Promise<Probe>[] = [];
  const run = (name: string, target: string, f: () => Promise<Omit<Probe, "name" | "target">>) =>
    jobs.push(
      f().then((r) => ({ name, target, ...r })).catch((e) => ({
        name, target, outcome: "inconclusive" as const,
        detail: e instanceof UnsafeUrlError ? "Not requested: the link was refused as unsafe." : "No usable answer to an automated request.",
      })),
    );

  if (portalUrl)
    run("Developer portal", portalUrl, async () => {
      const r = await fetcher(portalUrl);
      if (r.status === 404 || r.status === 410) return { outcome: "fail", detail: `HTTP ${r.status}: this address may be out of date.` };
      if (r.status >= 400) return { outcome: "inconclusive", detail: `HTTP ${r.status} to an automated request.` };
      const from = new URL(portalUrl), to = new URL(r.url);
      const moved = from.host + from.pathname.replace(/\/$/, "") !== to.host + to.pathname.replace(/\/$/, "");
      const login = moved && /(^|[/.-])(log-?in|sign-?in|sso|authwall|accounts?)([/.-]|$)/i.test(to.host + to.pathname);
      const asks = /type="?password|(need|have) to (sign|log) ?in|(sign|log) ?in to (continue|your|view|see|create)/i.test(r.body);
      if (login) return { outcome: "pass", detail: `The page exists and sends you to a sign-in at ${to.host}. A human has to take over here.` };
      return { outcome: "pass", detail: asks ? "The page loads and asks you to sign in. A human has to take over here." : "The page loads. It may still ask you to sign in before you can create an app." };
    });

  // Templated hosts such as {shop}.example.com cannot be requested.
  const concrete = (u: string | null): u is string => !!u && !/[{}<>[\]]|%7B/i.test(u);
  if (concrete(authorizeUrl))
    run("Authorize endpoint", authorizeUrl, async () => {
      const u = new URL(authorizeUrl);
      u.search = new URLSearchParams({ ...Object.fromEntries(u.searchParams), response_type: "code", client_id: DUMMY, redirect_uri: "https://example.com/callback", state: "check" }).toString();
      const r = await fetcher(u.href, { maxRedirects: 0 });
      if (r.status === 404 || r.status === 410) {
        // Some providers answer 404 for an unknown client id, so 404 alone proves nothing.
        return { outcome: "inconclusive", detail: `HTTP ${r.status} for a made-up client id.` };
      }
      if (r.status >= 500 || r.status === 429 || r.status === 403) return { outcome: "inconclusive", detail: `HTTP ${r.status} to an automated request.` };
      // A site that answers every address the same way tells us nothing.
      const other = new URL(u);
      other.pathname = `${u.pathname.replace(/\/$/, "")}-no-such-page-7f3a`;
      const control = await fetcher(other.href, { maxRedirects: 0 }).catch(() => null);
      const place = (x: SafeResponse) => (x.headers.location ?? "").split("?")[0];
      if (control && control.status === r.status && place(control) === place(r))
        return { outcome: "inconclusive", detail: `HTTP ${r.status}, but a made-up address on the same site answers the same way.` };
      return { outcome: "pass", detail: `Answered HTTP ${r.status} for a made-up client id, and differently for a made-up address.` };
    });

  if (concrete(tokenUrl))
    run("Token endpoint", tokenUrl, async () => {
      const r = await fetcher(tokenUrl, {
        method: "POST",
        maxRedirects: 0,
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams({ grant_type: "authorization_code", code: "not-a-real-code", client_id: DUMMY, client_secret: "not-a-real-secret", redirect_uri: "https://example.com/callback" }).toString(),
      });
      const err = /"?(invalid_[a-z_]+|incorrect_client_credentials|bad_client_[a-z_]+|unauthorized_client|unsupported_grant_type)/i.exec(r.body)?.[1];
      if (err) return { outcome: "pass", detail: `Rejected made-up credentials with "${err}" (HTTP ${r.status}), as a token endpoint should.` };
      // GitHub, for one, answers 404 here for a client id it does not know.
      if (r.status === 404) return { outcome: "inconclusive", detail: "HTTP 404. Some providers answer this way for an unknown client id, so it does not settle whether the address is right." };
      return { outcome: "inconclusive", detail: `HTTP ${r.status} without a standard OAuth error.` };
    });
  return Promise.all(jobs);
}

export async function verify(d: Draft): Promise<Verification> {
  const [claims, probes] = await Promise.all([verifyClaims(d.claims), probe(d)]);
  return { checkedAt: new Date().toISOString(), claims, probes };
}
