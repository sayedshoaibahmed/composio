import toolkits from "@/data/toolkits.json";
import type { Guide } from "./schema";
import { getGuide, libraryGuides, liveGuides, slugify } from "./store";

export type Toolkit = { name: string; slug: string; managed: boolean };
export const TOOLKITS = toolkits.items as Toolkit[];
export const TOOLKITS_DATE = toolkits.fetchedAt;

const squash = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export function findToolkit(name: string): Toolkit | null {
  const q = squash(name);
  return TOOLKITS.find((t) => squash(t.slug) === q || squash(t.name) === q) ?? null;
}

/** Null when the text cannot be a product name or website. */
export function cleanInput(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.normalize("NFKC").replace(/[\p{C}<>]/gu, " ").replace(/\s+/g, " ").trim();
  return s.length >= 2 && s.length <= 100 && /[\p{L}\p{N}]/u.test(s) ? s : null;
}

export function hostOf(s: string): string | null {
  if (!/^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(\/\S*)?$/i.test(s)) return null;
  try {
    return new URL(/^https?:/i.test(s) ? s : `https://${s}`).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** Finds a guide that already answers the request, by slug, name or website. */
export async function findGuide(input: string): Promise<Guide | null> {
  const named = slugify(input);
  const direct = named ? await getGuide(named) : null;
  if (direct) return direct;
  const host = hostOf(input);
  const q = squash(input);
  const all = [...(await libraryGuides()), ...(await liveGuides())];
  return all.find((g) =>
    host ? hostOf(g.app.website) === host : squash(g.app.name) === q || g.meta.askedAs?.some((a) => squash(a) === q),
  ) ?? null;
}
