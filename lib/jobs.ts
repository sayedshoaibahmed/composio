import { createHash } from "node:crypto";
import { UserError } from "./engine";
import { hostOf } from "./find";
import { generateGuide, type Progress } from "./pipeline";
import type { Draft } from "./schema";
import { acquire, getGuide, libraryGuides, release, saveLive, slugify, withinLimit } from "./store";

export type JobEvent = Progress | { type: "done"; slug: string } | { type: "error"; message: string };
export type Job = { events: JobEvent[]; listeners: Set<(e: JobEvent) => void>; finished: boolean; promise: Promise<void> };
export class Refused extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// Survives dev reloads. People asking for the same app share one run, and a reader who
// reconnects gets every event so far.
const g = globalThis as unknown as { __jobs?: Map<string, Job>; __starting?: Map<string, Promise<Job>> };
const jobs = (g.__jobs ??= new Map());
const starting = (g.__starting ??= new Map());

/** A guide's address belongs to the website it was written for. A different site that
 *  claims the same name gets its own address instead of replacing the first guide. */
export async function slugForDraft(d: Pick<Draft, "app">): Promise<string> {
  const host = hostOf(d.app.website) ?? "unknown";
  const base = slugify(d.app.name) || `app-${createHash("sha256").update(d.app.name).digest("hex").slice(0, 10)}`;
  if ((await libraryGuides()).some((x) => x.slug === base)) return slugify(`${base}-live-${host}`);
  const taken = await getGuide(base);
  return !taken || hostOf(taken.app.website) === host ? base : slugify(`${base}-${host}`);
}

const LOCK_SECONDS = 900;

/** Joins the running job for this app, or starts one if the limits allow it. */
export function joinOrStart(key: string, app: string, visitor: string, hint?: string): Promise<Job> {
  const running = jobs.get(key);
  if (running && !running.finished) return Promise.resolve(running);
  // Registered before the first await, so simultaneous requests cannot both start a run.
  let p = starting.get(key);
  if (!p) {
    p = start(key, app, visitor, hint).finally(() => starting.delete(key));
    starting.set(key, p);
  }
  return p;
}

async function start(key: string, app: string, visitor: string, hint?: string): Promise<Job> {
  const locks: string[] = [];
  const freeAll = () => Promise.all(locks.map((l) => release(l).catch(() => {})));
  try {
    if (!(await acquire(`app:${key}`, LOCK_SECONDS)))
      throw new Refused(409, "This app is already being researched. Search for it again in a few minutes to open the guide.");
    locks.push(`app:${key}`);
    const slots = Number(process.env.MAX_CONCURRENT || 3);
    for (let i = 0; i < slots && locks.length < 2; i++) if (await acquire(`slot:${i}`, LOCK_SECONDS)) locks.push(`slot:${i}`);
    if (locks.length < 2) throw new Refused(429, "Several guides are being researched right now. Try again in a few minutes.");
    if (!(await withinLimit(`ip:${visitor}`, Number(process.env.MAX_PER_HOUR || 6), 3600))) throw new Refused(429, "You have reached the hourly limit for new guides.");
    if (!(await withinLimit("all", Number(process.env.MAX_PER_DAY || 40), 86_400))) throw new Refused(429, "The daily limit for new guides has been reached.");
  } catch (e) {
    await freeAll();
    throw e;
  }

  const job: Job = { events: [], listeners: new Set(), finished: false, promise: Promise.resolve() };
  jobs.set(key, job);
  const emit = (e: JobEvent) => {
    job.events.push(e);
    for (const l of [...job.listeners]) l(e);
  };
  job.promise = generateGuide(app, { slugFor: slugForDraft, save: saveLive, onProgress: emit, hint })
    .then((guide): JobEvent => ({ type: "done", slug: guide.slug }))
    .catch((e): JobEvent => {
      if (!(e instanceof UserError)) console.error("[job]", key, e);
      return { type: "error", message: e instanceof UserError ? e.message : "Something went wrong while building the guide. Try again." };
    })
    .then(async (last) => {
      await freeAll();
      job.finished = true;
      emit(last);
      setTimeout(() => jobs.get(key) === job && jobs.delete(key), 60_000).unref?.();
    });
  return job;
}
