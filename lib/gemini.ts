import { check, draftJsonSchema, UserError, WRITING, type RunArgs } from "./engine";
import { SYSTEM } from "./prompt";
import type { Draft } from "./schema";
import { safeFetch } from "./safe-fetch";
import { readableText } from "./verify";

/** The free engine: Gemini decides, Tavily searches, and our own fetcher opens pages.
 *  Google's search tool is not part of Gemini's free tier, which is why search is separate.
 *  https://aistudio.google.com/docs/interactions */

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/interactions";
// Each model has its own free allowance, so a run moves to the next one when it hits a limit.
// These answered in 1 to 4 seconds on the free tier (27 Dec 2026). The newest large models refused or
// took 40 seconds and more, which a hosted run cannot afford.
export const geminiModels = () => (process.env.GEMINI_MODELS || "gemini-3-flash-preview,gemini-2.5-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite").split(",").map((m) => m.trim()).filter(Boolean);

type Json = Record<string, unknown>;
type Step = Json & { type: string; id?: string; name?: string; arguments?: Json };

const MAX_SEARCHES = 6;
const MAX_OPENS = 14;
const PAGE_CHARS = 24_000;
const REPLY_MS = 60_000;

/* Gemini accepts a subset of JSON Schema. Send plain types only, and make every field that
 * may be null optional; fillNulls puts the nulls back before our own full validation. */
const nullable = (s: Json) => (Array.isArray(s.anyOf) && s.anyOf.some((x: Json) => x.type === "null")) || (Array.isArray(s.type) && s.type.includes("null"));
/** The same schema without the null option, however it was written. */
const nonNull = (s: Json): Json =>
  Array.isArray(s.anyOf) ? (s.anyOf as Json[]).find((x) => x.type !== "null")! : { ...s, type: (s.type as string[]).find((t) => t !== "null") };

export function simplify(s: Json): Json {
  if (nullable(s)) {
    const real = nonNull(s);
    return simplify({ ...real, description: [s.description ?? real.description, "Leave out if unknown."].filter(Boolean).join(". ") });
  }
  const out: Json = {};
  for (const k of ["type", "description", "enum"]) if (k in s) out[k] = s[k];
  if (s.items) out.items = simplify(s.items as Json);
  if (s.properties) {
    const props = s.properties as Record<string, Json>;
    out.properties = Object.fromEntries(Object.entries(props).map(([k, v]) => [k, simplify(v)]));
    out.required = ((s.required as string[]) ?? []).filter((k) => !nullable(props[k]));
  }
  return out;
}

export function fillNulls(s: Json, v: unknown): unknown {
  if (nullable(s)) return v == null ? null : fillNulls(nonNull(s), v);
  if (Array.isArray(v) && s.items) return v.map((x) => fillNulls(s.items as Json, x));
  if (v && typeof v === "object" && !Array.isArray(v) && s.properties) {
    const out = { ...(v as Json) };
    for (const [k, p] of Object.entries(s.properties as Record<string, Json>)) if (k in out || nullable(p)) out[k] = fillNulls(p, out[k]);
    return out;
  }
  return v;
}

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => (clearTimeout(t), reject(signal.reason));
    const t = setTimeout(() => (signal.removeEventListener("abort", stop), resolve()), ms);
    signal.addEventListener("abort", stop, { once: true });
  });

/* ---------------- tools ---------------- */

let line: Promise<unknown> = Promise.resolve();
/** Without a key, Tavily refuses simultaneous searches, so they go one at a time. */
function search(query: string, signal: AbortSignal): Promise<string> {
  if (process.env.TAVILY_API_KEY) return searchOnce(query, signal);
  const mine = line.then(() => searchOnce(query, signal));
  line = mine.catch(() => {});
  return mine;
}

async function searchOnce(query: string, signal: AbortSignal, retried = false): Promise<string> {
  const key = process.env.TAVILY_API_KEY;
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
    headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : { "x-tavily-access-mode": "keyless" }) },
    body: JSON.stringify({ query: query.slice(0, 380), max_results: 6 }),
  });
  const pause = Number(res.headers.get("retry-after") ?? 2);
  if (res.status === 429 && !retried && pause <= 15) {
    await wait(pause * 1000, signal);
    return searchOnce(query, signal, true);
  }
  if (!res.ok) {
    console.error("[engine:gemini] search", res.status, (await res.text()).slice(0, 300));
    if (res.status === 401) throw new UserError("The server's Tavily search key was rejected.");
    return `Search is unavailable (HTTP ${res.status}). Open the provider's developer site directly instead.`;
  }
  const { results = [] } = (await res.json()) as { results?: { title: string; url: string; content: string }[] };
  return results.length ? results.map((r) => `${r.title}\n${r.url}\n${r.content.slice(0, 500)}`).join("\n\n") : "No results.";
}

async function open(url: string, from: number): Promise<string> {
  const res = await safeFetch(url);
  if (res.status >= 400) return `The page answered HTTP ${res.status}. Do not cite it. Try another official page.`;
  const { text, links } = readableText(res.body, res.url);
  if (text.length < 200) return "The page has almost no readable text, probably because it needs JavaScript. Do not cite it. Try another official page.";
  const part = text.slice(from, from + PAGE_CHARS);
  const more = from + PAGE_CHARS < text.length ? `\n\n[More text follows. Open again with from=${from + PAGE_CHARS} only if you need it.]` : "";
  return `Address: ${res.url}\n\n${part}${more}${from ? "" : `\n\nLinks on this page:\n${links.slice(0, 50).join("\n")}`}`;
}

/* ---------------- model ---------------- */

/** Free models write a tidy first draft that claims more than it found, so it is never the last one. */
const REVIEW = `The format is valid. Before it is accepted, check your own draft as a sceptical reviewer, then submit the complete corrected guide:
- Every fact in technical, steps, blockers and prerequisites must rest on a claim whose quote says that very thing. Add the missing claims (10 to 20 in total) from pages you opened. Delete facts you cannot support.
- Not finding a review process is not proof that there is none. If no page says that no review is needed, say in approvalNote that you found no documented review, set the customers basis to "estimated", and add it to unknowns with whom to ask.
- Look for limits, warnings, caps, marketplace or partner rules and brand policies that affect customers. Open one or two more official pages if you have not looked.
- unknowns must list what you could not confirm.
- Signing in and pressing create or submit in the provider's website is always a human step.
- Token lifetime, scopes and menu names must be copied from a page, not remembered.`;

type Reply = { steps: Step[]; status: string };
class Limited extends Error {
  constructor(public daily: boolean) {
    super("model unavailable");
  }
}

async function ask(model: string, body: Json, signal: AbortSignal): Promise<Reply> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(ENDPOINT, {
        method: "POST",
        signal: AbortSignal.any([signal, AbortSignal.timeout(REPLY_MS)]),
        headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY ?? "" },
        body: JSON.stringify({ ...body, model }),
      });
    } catch (e) {
      if (signal.aborted) throw e;
      if (e instanceof Error && e.name === "TimeoutError") {
        console.error("[engine:gemini] too slow", model);
        throw new Limited(false);
      }
      if (attempt < 2) { await wait(1000 * 2 ** attempt, signal); continue; }
      console.error("[engine:gemini]", e);
      throw new UserError("The research service could not be reached.");
    }
    if (res.ok) {
      const r = (await res.json()) as { steps?: Step[]; status?: string; errors?: { code: string; message: string }[] };
      if (r.errors?.length) console.error("[engine:gemini]", model, r.status, JSON.stringify(r.errors).slice(0, 500));
      return { steps: r.steps ?? [], status: r.status ?? "" };
    }
    const text = await res.text();
    if (res.status === 429) {
      console.error("[engine:gemini] limit", model, text.slice(0, 300));
      throw new Limited(/quota_exceeded|per ?day/i.test(text));
    }
    if (res.status === 404) {
      console.error("[engine:gemini] retired", model, text.slice(0, 300));
      throw new Limited(true);
    }
    if (res.status >= 500) {
      if (attempt < 2) { await wait(1500 * (attempt + 1), signal); continue; }
      console.error("[engine:gemini] unavailable", model, res.status, text.slice(0, 300));
      throw new Limited(false); // often one overloaded model while the others answer
    }
    console.error("[engine:gemini]", model, res.status, text.slice(0, 1000));
    if (/API_KEY_INVALID|API key not valid/i.test(text) || res.status === 401 || res.status === 403) throw new UserError("The server's Gemini API key was rejected.");
    throw new UserError("The research service returned an error. Try again shortly.");
  }
}

type Result = { draft: Draft; model: string };

export async function runGemini(args: RunArgs): Promise<Result> {
  const kept: { first: Result | null } = { first: null };
  try {
    return await converse(args, kept);
  } catch (e) {
    // A valid first draft is worth more than an error; the source check still follows.
    if (kept.first && !args.signal.aborted) return kept.first;
    throw e;
  }
}

async function converse({ prompt, signal, onActivity }: RunArgs, kept: { first: Result | null }): Promise<Result> {
  const started = Date.now();
  const lateAfter = process.env.VERCEL ? 110_000 : 300_000;
  const full = draftJsonSchema();
  const text = { type: "string" };
  const tools = [
    { type: "function", name: "web_search", description: "Search the web. Returns titles, addresses and snippets. A snippet is not a source: open the page before citing it.", parameters: { type: "object", properties: { query: text }, required: ["query"] } },
    { type: "function", name: "open_page", description: "Open a public web page and read its text. Each line is a separate block, heading or table cell. Copy quotes from within ONE line: words joined from two lines fail the check.", parameters: { type: "object", properties: { url: text, from: { type: "integer", description: "Character to start from when a long page was cut. Normally left out." } }, required: ["url"] } },
    { type: "function", name: "submit_guide", description: "Hand in the finished guide, once the research is complete. If it returns problems, fix them and call it again with the complete guide.", parameters: simplify(full) },
  ];
  // Stateless: the whole history is sent each time, so nothing is stored at Google
  // between turns and the run can continue on a different model.
  const history: Step[] = [{ type: "user_input", content: [{ type: "text", text: `${prompt}\n\nCall several tools at once when you can. When you are done, call submit_guide.` }] }];
  const body = { store: false, system_instruction: SYSTEM, tools, input: history, generation_config: { thinking_level: "high", max_output_tokens: 65_536 } };

  const models = geminiModels();
  // When each model may be asked again. Earlier models are preferred whenever they are free.
  const restUntil = new Map<string, number>();
  let pauses = 0;
  let bad = 0;
  const used = { web_search: 0, open_page: 0 };
  const seen = new Map<string, Promise<string>>();

  for (let turn = 0; turn < 24; ) {
    const model = models.find((m) => (restUntil.get(m) ?? 0) <= Date.now());
    if (!model) {
      if (models.every((m) => restUntil.get(m) === Infinity)) throw new UserError("Today's free research allowance is used up. Try again tomorrow. Existing guides still open.");
      if (++pauses > 3) throw new UserError("The free research service is busy. Try again in a few minutes.");
      onActivity({ kind: "note", text: "The free service is busy. Waiting before trying again" });
      await wait(Math.max(0, Math.min(...models.map((m) => restUntil.get(m) ?? 0)) - Date.now()) + 50, signal);
      continue;
    }
    let reply: Reply;
    try {
      reply = await ask(model, body, signal);
    } catch (e) {
      if (!(e instanceof Limited)) throw e;
      restUntil.set(model, e.daily ? Infinity : Date.now() + 30_000);
      continue;
    }
    turn++;

    const calls = reply.steps.filter((s) => s.type === "function_call");
    if (!calls.length) {
      if (++bad > 2) throw new UserError(reply.status === "incomplete" ? "The guide came out too long to finish. Try again." : "The agent could not produce a complete guide for this app.");
      if (reply.status === "completed") history.push(...reply.steps);
      history.push({ type: "user_input", content: [{ type: "text", text: "Call submit_guide now with what you have. Put anything unresolved in unknowns." }] });
      continue;
    }
    history.push(...reply.steps); // exactly as received, thought signatures included

    const late = Date.now() - started > lateAfter;
    const answers = await Promise.all(calls.map(async (c): Promise<{ done: Draft } | { text: string }> => {
      const a = c.arguments ?? {};
      if (c.name === "submit_guide") {
        onActivity(WRITING);
        const r = check(fillNulls(full, a));
        if (r.ok) {
          if (kept.first || Date.now() - started > lateAfter) return { done: r.draft };
          kept.first = { draft: r.draft, model: model };
          if (r.draft.identity !== "found") return { done: r.draft };
          onActivity({ kind: "note", text: "Reviewing its own draft" });
          return { text: REVIEW };
        }
        onActivity({ kind: "note", text: "Fixing gaps in the draft" });
        return { text: `Fix these and submit the complete guide again:\n${r.problems}` };
      }
      if (c.name !== "web_search" && c.name !== "open_page") return { text: "There is no such tool." };
      const input = String((c.name === "web_search" ? a.query : a.url) ?? "").trim();
      const from = Math.max(0, Math.floor(Number(a.from) || 0));
      if (!input) return { text: "The input was empty." };
      if (late || ++used[c.name] > (c.name === "web_search" ? MAX_SEARCHES : MAX_OPENS)) return { text: "The research budget is used up. Call submit_guide now with what you have. Put anything unresolved in unknowns." };
      onActivity({ kind: c.name === "web_search" ? "search" : "open", text: input });
      const key = `${c.name} ${from} ${input}`;
      if (!seen.has(key)) seen.set(key, c.name === "web_search" ? search(input, signal) : open(input, from));
      try {
        return { text: await seen.get(key)! };
      } catch (e) {
        if (signal.aborted || e instanceof UserError) throw e;
        return { text: `Could not do that: ${e instanceof Error ? e.message : "unknown error"}. Try another page.` };
      }
    }));
    for (const r of answers) if ("done" in r) return { draft: r.done, model: model };
    answers.forEach((r, i) => history.push({ type: "function_result", name: calls[i].name, call_id: calls[i].id, result: [{ type: "text", text: (r as { text: string }).text }] }));
  }
  throw new UserError("The agent could not produce a complete guide for this app.");
}
