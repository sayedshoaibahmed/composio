import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const pages = vi.hoisted(() => ({ get: async (_u: string): Promise<unknown> => null }));
vi.mock("../lib/safe-fetch", async (o) => ({ ...(await o<typeof import("../lib/safe-fetch")>()), safeFetch: (u: string) => pages.get(u) }));
const { runGemini, simplify, fillNulls } = await import("../lib/gemini");
const { check, draftJsonSchema, UserError } = await import("../lib/engine");
const { DraftSchema } = await import("../lib/schema");
const { containsQuote, readableText } = await import("../lib/verify");

const guide = DraftSchema.parse(JSON.parse(readFileSync("data/guides/github.json", "utf8")));
/** What the model sends: nulls are left out. */
const sent = JSON.parse(JSON.stringify(guide, (_k, v) => (v === null ? undefined : v)));
const call = (name: string, args: unknown, id = name) => ({ type: "function_call", id, name, arguments: args });
const ok = (...steps: unknown[]) => Response.json({ status: "requires_action", steps });
const limit = (code: string) => Response.json({ error: { code, message: "" } }, { status: 429 });

type Sent = { model: string; store: boolean; input: { type: string; call_id?: string; result?: { text: string }[] }[] };
let asked: Sent[];
let searches: RequestInit[];
function gemini(...replies: ((b: Sent) => Response)[]) {
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.includes("tavily")) return searches.push(init), Response.json({ results: [{ title: "Docs", url: "https://x.example.com/docs", content: "snippet" }] });
    const b = JSON.parse(init.body as string) as Sent;
    asked.push(b);
    return (replies[asked.length - 1] ?? replies.at(-1)!)(b);
  });
}
const activity: string[] = [];
const run = () => runGemini({ prompt: "p", signal: AbortSignal.timeout(10_000), onActivity: (a) => activity.push(a.kind) });
beforeEach(() => {
  asked = []; searches = []; activity.length = 0;
  process.env.GEMINI_API_KEY = "test";
  process.env.GEMINI_MODELS = "a,b";
  delete process.env.TAVILY_API_KEY;
  pages.get = async (u) => ({ status: 200, url: u, headers: {}, body: `<html><body><p>${"Useful text. ".repeat(40)}</p><a href="/next">n</a></body>` });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("schema sent to Gemini", () => {
  it("uses only plain keywords, and a full guide survives the round trip", () => {
    expect(JSON.stringify(simplify(draftJsonSchema()))).not.toMatch(/"(anyOf|pattern|default|additionalProperties|minimum)":|"null"/);
    const r = check(fillNulls(draftJsonSchema(), sent));
    expect(r.ok && r.draft).toEqual(guide);
  });
  it("does not hide a field that is required and missing", () => {
    const { headline: _h, ...rest } = sent;
    expect(check(fillNulls(draftJsonSchema(), rest)).ok).toBe(false);
  });
});

describe("Gemini agent", () => {
  it("searches, opens a page, submits, and echoes model steps unchanged", async () => {
    const thought = { type: "thought", signature: "sig" };
    gemini(() => ok(thought, call("web_search", { query: "q" }), call("open_page", { url: "https://x.example.com/docs" })), () => ok(call("submit_guide", sent)));
    const r = await run();
    expect(r).toEqual({ draft: guide, model: "a" });
    expect(asked[1].store).toBe(false);
    expect(asked[1].input[1]).toEqual(thought);
    const results = asked[1].input.filter((s) => s.type === "function_result");
    expect(results.map((s) => s.call_id)).toEqual(["web_search", "open_page"]);
    expect(results[1].result![0].text).toContain("https://x.example.com/next");
    expect(new Headers(searches[0].headers).get("x-tavily-access-mode")).toBe("keyless");
    expect(activity).toEqual(["search", "open", "note"]);
  });
  it("sends problems back and accepts the corrected guide", async () => {
    gemini(() => ok(call("submit_guide", { ...sent, headline: undefined })), (b) => (expect(b.input.at(-1)!.result![0].text).toContain("headline"), ok(call("submit_guide", sent))));
    expect((await run()).draft).toEqual(guide);
  });
  it("moves to the next model at a limit", async () => {
    gemini(() => limit("rate_limit_exceeded"), () => ok(call("submit_guide", sent)));
    expect((await run()).model).toBe("b");
  });
  it("says so when every free allowance is used up", async () => {
    gemini(() => limit("quota_exceeded"));
    await expect(run()).rejects.toThrow("free research allowance is used up");
    expect(asked).toHaveLength(2);
  });
  it("reports a rejected key, in the shape Google really sends", async () => {
    gemini(() => Response.json([{ error: { code: 400, message: "API key not valid. Please pass a valid API key.", details: [{ reason: "API_KEY_INVALID" }] } }], { status: 400 }));
    await expect(run()).rejects.toThrow("Gemini API key was rejected");
  });
  it("survives a failed page and stops the agent opening pages forever", async () => {
    pages.get = async () => { throw new Error("timed out"); };
    let n = 0;
    gemini((b) => {
      const last = b.input.at(-1)?.result?.[0].text ?? "";
      return last.includes("budget is used up") ? ok(call("submit_guide", sent)) : ok(call("open_page", { url: `https://x.example.com/${n++}` }));
    });
    expect((await run()).draft).toEqual(guide);
    expect(n).toBe(15);
  });
  it("gives up on a model that never calls a tool", async () => {
    gemini(() => Response.json({ status: "completed", steps: [{ type: "model_output", content: [] }] }));
    await expect(run()).rejects.toBeInstanceOf(UserError);
    expect(asked).toHaveLength(3);
  });
});

it("a quote copied from what the agent reads passes the quote check", () => {
  const html = '<html><body><h1>Apps &amp; keys</h1><p>Refresh tokens <b>expire</b> after&nbsp;sixty days.</p></body>';
  const { text } = readableText(html, "https://x.example.com");
  expect(text).toBe("Apps & keys\nRefresh tokens expire after sixty days.");
  expect(containsQuote(html, "Refresh tokens expire after sixty days")).toBe(true);
});
