import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { tmpdir } from "node:os";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { cautious, DraftSchema, draftProblems, type Draft } from "./schema";
import { CALLBACK, SYSTEM } from "./prompt";
import { runGemini } from "./gemini";

export type Activity = { kind: "search" | "open" | "note"; text: string };
export type EngineName = "gemini" | "api" | "cli" | "none";
export type RunArgs = { prompt: string; signal: AbortSignal; onActivity: (a: Activity) => void };

export const WRITING: Activity = { kind: "note", text: "Writing the guide from what it read" };

/** An error whose message is safe and useful to show to the person waiting. */
export class UserError extends Error {}

export const MODEL = process.env.AGENT_MODEL || "claude-opus-5-6";
const EFFORT = (["low", "medium", "high"] as const).find((e) => e === process.env.AGENT_EFFORT) ?? "medium";

export function engineName(): EngineName {
  const choice = process.env.AGENT_ENGINE;
  if (choice === "gemini" || choice === "api" || choice === "cli" || choice === "none") return choice;
  if (process.env.GEMINI_API_KEY) return "gemini";
  if (process.env.ANTHROPIC_API_KEY) return "api";
  // The CLI runs on the developer's own Claude sign-in, so it is never picked on a server.
  return process.env.NODE_ENV === "production" ? "none" : "cli";
}

/** Returns the draft and the model that wrote it. */
export async function runEngine(args: RunArgs): Promise<{ draft: Draft; model: string }> {
  const e = engineName();
  if (e === "gemini") return runGemini(args);
  if (e === "api") return { draft: await runApi(args), model: MODEL };
  if (e === "cli") return { draft: await runCli(args), model: MODEL };
  throw new UserError("Live research is not switched on for this deployment.");
}

/** A wrong host here would send people's login codes to a stranger, so the address is never
 *  left to the model. A real run wrote backend.calendly.dev. */
export const fixCallback = (s: string) => s.replace(/https?:\/\/[^\s"'<>()`]*\/toolkits\/auth\/callback/gi, CALLBACK);

/** Models sometimes escape quotes twice, leaving \\" in the text people read. */
export function unescapeDeep(v: unknown): unknown {
  if (typeof v === "string") return fixCallback(v.replace(/\\"/g, '"'));
  if (Array.isArray(v)) return v.map(unescapeDeep);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unescapeDeep(x)]));
  return v;
}

export function check(input: unknown): { ok: true; draft: Draft } | { ok: false; problems: string } {
  const parsed = DraftSchema.safeParse(unescapeDeep(input));
  if (!parsed.success) return { ok: false, problems: z.prettifyError(parsed.error) };
  const problems = draftProblems(parsed.data);
  return problems.length ? { ok: false, problems: problems.join("\n") } : { ok: true, draft: cautious(parsed.data) };
}

export function draftJsonSchema() {
  const { $schema: _drop, ...schema } = z.toJSONSchema(DraftSchema) as Record<string, unknown>;
  return schema;
}

/* ---------------- Anthropic API: used when hosted ---------------- */

async function runApi({ prompt, signal, onActivity }: RunArgs): Promise<Draft> {
  const client = new Anthropic();
  const tools: Anthropic.Beta.Messages.BetaToolUnion[] = [
    { type: "web_search_20260318", name: "web_search", max_uses: 8 },
    { type: "web_fetch_20260318", name: "web_fetch", max_uses: 16, max_content_tokens: 25_000 },
    {
      name: "submit_guide",
      description: "Hand in the finished guide. Call it once, when the research is complete. If it returns problems, fix them and call it again.",
      input_schema: draftJsonSchema() as Anthropic.Beta.Messages.BetaTool.InputSchema,
      eager_input_streaming: true,
    },
  ];
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [
    { role: "user", content: `${prompt}\n\nWhen you are done, call submit_guide.` },
  ];
  let container: string | undefined;
  let dropped = 0;

  try {
    for (let turn = 0; turn < 14; turn++) {
      const stream = client.beta.messages.stream(
        {
          model: MODEL,
          max_tokens: 64_000,
          system: SYSTEM,
          cache_control: { type: "ephemeral" },
          output_config: { effort: EFFORT },
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          tools,
          messages,
          ...(container ? { container } : {}),
        },
        { signal },
      );
      stream.on("contentBlock", (b) => {
        if (b.type !== "server_tool_use") return;
        const input = b.input as { query?: string; url?: string };
        if (b.name === "web_search" && input.query) onActivity({ kind: "search", text: input.query });
        if (b.name === "web_fetch" && input.url) onActivity({ kind: "open", text: input.url });
      });

      stream.on("streamEvent", (ev) => {
        if (ev.type === "content_block_start" && ev.content_block.type === "tool_use") onActivity(WRITING);
      });

      let msg: Anthropic.Beta.Messages.BetaMessage;
      try {
        msg = await stream.finalMessage();
        dropped = 0;
      } catch (e) {
        // Unparseable tool input or a dropped connection: re-issue the turn, twice at most.
        if (signal.aborted || e instanceof Anthropic.APIError || dropped++ >= 2) throw e;
        continue;
      }
      container = msg.container?.id ?? container;

      if (msg.stop_reason === "refusal") throw new UserError("The model declined to research this app.");
      if (msg.stop_reason === "max_tokens") throw new UserError("The guide came out too long to finish. Try again.");
      messages.push({ role: "assistant", content: msg.content as Anthropic.Beta.Messages.BetaContentBlockParam[] });
      if (msg.stop_reason === "pause_turn") continue;
      if (msg.stop_reason !== "tool_use" && msg.stop_reason !== "end_turn") throw new UserError("The agent ran out of room before finishing this guide. Try the app's website address.");

      const calls = msg.content.filter((b) => b.type === "tool_use");
      if (msg.stop_reason !== "tool_use" || !calls.length) {
        messages.push({ role: "user", content: "Call submit_guide now with what you have. Put anything unresolved in unknowns." });
        continue;
      }
      const results: Anthropic.Beta.Messages.BetaToolResultBlockParam[] = [];
      for (const call of calls) {
        const r = check(call.input);
        if (r.ok) return r.draft;
        results.push({ type: "tool_result", tool_use_id: call.id, is_error: true, content: `Fix these and submit again:\n${r.problems}` });
      }
      onActivity({ kind: "note", text: "Fixing gaps in the draft" });
      messages.push({ role: "user", content: results });
    }
  } catch (e) {
    if (e instanceof UserError || signal.aborted) throw e;
    console.error("[engine:api]", e);
    if (e instanceof Anthropic.AuthenticationError) throw new UserError("The server's Anthropic API key was rejected.");
    if (e instanceof Anthropic.RateLimitError) throw new UserError("The research service is at its rate limit. Try again in a minute.");
    if (e instanceof Anthropic.APIConnectionError) throw new UserError("The research service could not be reached.");
    if (e instanceof Anthropic.APIError) throw new UserError("The research service returned an error. Try again shortly.");
    throw e;
  }
  throw new UserError("The agent could not produce a complete guide for this app.");
}

/* ---------------- Claude Code CLI: local use without an API key ---------------- */

async function runCli(args: RunArgs): Promise<Draft> {
  let prompt = args.prompt;
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await cliOnce({ ...args, prompt });
    const r = check(raw);
    if (r.ok) return r.draft;
    args.onActivity({ kind: "note", text: "Fixing gaps in the draft" });
    prompt = `This guide draft has problems. Fix only these and return the complete guide.\n\nProblems:\n${r.problems}\n\n<draft>\n${JSON.stringify(raw)}\n</draft>`;
  }
  throw new UserError("The agent could not produce a complete guide for this app.");
}

function cliOnce({ prompt, signal, onActivity }: RunArgs): Promise<unknown> {
  // Drop variables a parent Claude Code session sets, so the CLI uses its own sign-in.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => k === "CLAUDE_CODE_OAUTH_TOKEN" || k === "CLAUDE_CONFIG_DIR" || !/^CLAUDE/.test(k)),
  ) as NodeJS.ProcessEnv;
  return new Promise((resolve, reject) => {
    const child = spawn(
      /*turbopackIgnore: true*/ process.env.CLAUDE_CLI_PATH || "claude",
      [
        "-p", "--model", MODEL, "--effort", EFFORT, "--system-prompt", SYSTEM,
        // Only web reading: no shell, no files, no MCP servers, no project settings.
        "--tools", "WebSearch,WebFetch", "--allowedTools", "WebSearch,WebFetch",
        "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence",
        "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--json-schema", JSON.stringify(draftJsonSchema()),
      ],
      { cwd: tmpdir(), env, signal, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
    );
    let output: unknown;
    let failure: string | null = null;
    let stderr = "";
    child.stderr.on("data", (d) => (stderr = (stderr + d).slice(-2000)));
    child.stdin.on("error", () => {}); // reported through "close"
    child.stdin.end(prompt);

    const lines = createInterface({ input: child.stdout });
    lines.on("line", (line) => {
      let e;
      try {
        e = JSON.parse(line);
      } catch {
        return;
      }
      const block = e.type === "stream_event" && e.event?.type === "content_block_start" ? e.event.content_block : null;
      if (block?.type === "tool_use" && block.name === "StructuredOutput") onActivity(WRITING);
      if (e.type === "assistant") {
        if (e.error === "authentication_failed") failure = "The local Claude CLI is signed out. Run `claude auth login`, then try again.";
        for (const b of e.message?.content ?? []) {
          if (b.type !== "tool_use") continue;
          if (b.name === "WebSearch") onActivity({ kind: "search", text: String(b.input?.query ?? "") });
          if (b.name === "WebFetch") onActivity({ kind: "open", text: String(b.input?.url ?? "") });
        }
      }
      if (e.type === "result") {
        output = e.structured_output;
        if (e.is_error && !failure) failure = "The research agent stopped with an error. Try again shortly.";
      }
    });
    child.on("error", (e: NodeJS.ErrnoException) =>
      reject(e.code === "ENOENT" ? new UserError("No GEMINI_API_KEY or ANTHROPIC_API_KEY is set, and the Claude CLI was not found.") : e),
    );
    child.on("close", (code) => {
      if (output && !failure) return resolve(output);
      console.error("[engine:cli]", { code, failure, stderr });
      reject(new UserError(failure ?? "The research agent stopped before finishing. Try again."));
    });
  });
}
