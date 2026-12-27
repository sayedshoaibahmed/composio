import { toMarkdown } from "@/lib/markdown";
import { siteUrl } from "@/lib/format";
import { getGuide } from "@/lib/store";

export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const g = await getGuide((await params).slug);
  if (!g) return new Response("Guide not found\n", { status: 404 });
  return new Response(toMarkdown(g, `${siteUrl(req.headers.get("host"))}/g/${g.slug}`), { headers: { "content-type": "text/markdown; charset=utf-8" } });
}
