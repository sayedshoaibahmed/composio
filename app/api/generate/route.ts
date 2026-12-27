import { after } from "next/server";
import { engineName } from "@/lib/engine";
import { cleanInput, findGuide, findToolkit, hostOf } from "@/lib/find";
import { joinOrStart, Refused, type Job, type JobEvent } from "@/lib/jobs";
import { canSave, slugify } from "@/lib/store";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

const fail = (status: number, message: string) => Response.json({ message }, { status });

/** Visitors can invent the left side of x-forwarded-for. Vercel sets its own header;
 *  elsewhere the last entry is the one our own proxy added. */
function visitor(req: Request) {
  const h = process.env.VERCEL ? req.headers.get("x-vercel-forwarded-for") : req.headers.get("x-forwarded-for");
  return h?.split(",").at(-1)?.trim() || "local";
}

export async function POST(req: Request) {
  // A JSON content type forces a CORS preflight, so other sites cannot spend our budget.
  if (!req.headers.get("content-type")?.startsWith("application/json")) return fail(415, "Send JSON.");
  let body: { app?: unknown; refresh?: unknown };
  try {
    body = (await req.json()) ?? {};
  } catch {
    return fail(400, "That request was not valid JSON.");
  }
  const app = cleanInput(body.app);
  if (!app) return fail(400, "Enter a product name or website, between 2 and 100 characters.");

  if (body.refresh !== true) {
    const existing = await findGuide(app);
    if (existing) return stream([{ type: "done", slug: existing.slug }]);
  }

  const key = hostOf(app) ?? (slugify(app) || app.toLowerCase());
  if (engineName() === "none") return fail(503, "We have no guide for this app yet, and the research agent is off on this site because no API key is set. It also runs locally: see the README. Guides it wrote are listed under “Researched live by the agent”.");
  if (!canSave) return fail(503, "New guides cannot be saved on this site yet because its storage is not connected. Existing guides still open.");
  const kit = findToolkit(app);
  let job: Job;
  try {
    job = await joinOrStart(key, app, visitor(req), kit ? `It is listed as the "${kit.name}" toolkit in Composio's OAuth directory.` : undefined);
  } catch (e) {
    if (e instanceof Refused) return fail(e.status, e.message);
    console.error("[generate]", e);
    return fail(503, "New guides cannot be started right now. Try again shortly.");
  }
  after(() => job.promise); // keeps a serverless instance alive if the reader leaves
  return stream(job.events, job);
}

function stream(past: JobEvent[], job?: { listeners: Set<(e: JobEvent) => void>; finished: boolean }) {
  const enc = new TextEncoder();
  let stop = () => {};
  return new Response(
    new ReadableStream({
      start(c) {
        const ended = (e: JobEvent) => e.type === "done" || e.type === "error";
        let closed = false;
        // Blank lines keep proxies from closing a quiet connection.
        const beat = setInterval(() => !closed && c.enqueue(enc.encode("\n")), 15_000);
        stop = () => {
          closed = true;
          clearInterval(beat);
          job?.listeners.delete(send);
        };
        const send = (e: JobEvent) => {
          if (closed) return;
          c.enqueue(enc.encode(JSON.stringify(e) + "\n"));
          if (ended(e)) {
            stop();
            c.close();
          }
        };
        job?.listeners.add(send);
        for (const e of [...past]) send(e);
      },
      cancel: () => stop(), // the job itself keeps running and is saved
    }),
    { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } },
  );
}
