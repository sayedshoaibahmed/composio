import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Guide } from "./schema";

/** Library guides ship with the repo and are read-only. Live guides go to Redis when it is
 *  configured (needed on serverless hosts, whose disks do not last), otherwise to .data/. */

const LIBRARY = path.join(process.cwd(), "data", "guides");
const SAMPLES = path.join(process.cwd(), "data", "samples"); // unreviewed live runs kept as examples
const LIVE = path.join(process.env.DATA_DIR || path.join(process.cwd(), ".data"), "guides");
const redisUrl = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const HASH = "oauth-guides";

export const isSlug = (s: string) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(s) && s.length <= 80;
export const slugify = (s: string) =>
  s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");

async function redis<T>(...command: (string | number)[]): Promise<T> {
  const r = await fetch(redisUrl!, {
    method: "POST",
    headers: { authorization: `Bearer ${redisToken}` },
    body: JSON.stringify(command),
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`Redis answered ${r.status}`);
  return (await r.json()).result as T;
}
const hasRedis = Boolean(redisUrl && redisToken);
/** Vercel's disk is read-only, so without Redis a finished guide would be lost. */
export const canSave = hasRedis || !process.env.VERCEL;

async function readDir(dir: string): Promise<Guide[]> {
  let files: string[];
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith(".json"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  return Promise.all(files.map(async (f) => JSON.parse(await readFile(path.join(dir, f), "utf8")) as Guide));
}

async function readOne(dir: string, slug: string): Promise<Guide | null> {
  try {
    return JSON.parse(await readFile(path.join(dir, `${slug}.json`), "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

export const libraryGuides = () => readDir(LIBRARY);

export async function liveGuides(): Promise<Guide[]> {
  const saved = hasRedis
    ? (await redis<string[]>("HVALS", HASH)).map((s) => JSON.parse(s) as Guide)
    : await readDir(LIVE);
  const known = new Set(saved.map((g) => g.slug));
  const all = [...saved, ...(await readDir(SAMPLES)).filter((g) => !known.has(g.slug))];
  return all.sort((a, b) => b.meta.createdAt.localeCompare(a.meta.createdAt));
}

export async function getGuide(slug: string): Promise<Guide | null> {
  if (!isSlug(slug)) return null;
  const fromRedis = async (): Promise<Guide | null> => {
    const s = await redis<string | null>("HGET", HASH, slug);
    return s ? JSON.parse(s) : null;
  };
  return (
    (await readOne(LIBRARY, slug)) ??
    (hasRedis ? await fromRedis() : await readOne(LIVE, slug)) ??
    (await readOne(SAMPLES, slug))
  );
}

export async function saveLive(g: Guide) {
  if (!isSlug(g.slug)) throw new Error("bad slug");
  if (hasRedis) return void (await redis("HSET", HASH, g.slug, JSON.stringify(g)));
  await mkdir(LIVE, { recursive: true });
  const file = path.join(LIVE, `${g.slug}.json`);
  await writeFile(`${file}.tmp`, JSON.stringify(g, null, 2));
  await rename(`${file}.tmp`, file);
}

const held = new Map<string, number>();
/** Takes a named lock that expires by itself. False when someone else holds it. */
export async function acquire(name: string, seconds: number): Promise<boolean> {
  if (hasRedis) return (await redis<string | null>("SET", `lock:${name}`, "1", "NX", "EX", seconds)) === "OK";
  if ((held.get(name) ?? 0) > Date.now()) return false;
  held.set(name, Date.now() + seconds * 1000);
  return true;
}
export async function release(name: string) {
  if (hasRedis) await redis("DEL", `lock:${name}`);
  else held.delete(name);
}

const memory = new Map<string, { n: number; until: number }>();
/** Counts one use and says whether it is within the limit for the window. */
export async function withinLimit(key: string, limit: number, seconds: number): Promise<boolean> {
  const bucket = `limit:${key}:${Math.floor(Date.now() / 1000 / seconds)}`;
  if (hasRedis) {
    const n = await redis<number>("INCR", bucket);
    if (n === 1) await redis("EXPIRE", bucket, seconds);
    return n <= limit;
  }
  const now = Date.now();
  for (const [k, v] of memory) if (v.until < now) memory.delete(k);
  const entry = memory.get(bucket) ?? { n: 0, until: now + seconds * 1000 };
  entry.n++;
  memory.set(bucket, entry);
  return entry.n <= limit;
}
