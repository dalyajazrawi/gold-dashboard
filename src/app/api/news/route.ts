import { FeedError, loadNews } from "@/lib/feed";

export async function GET() {
  try {
    const events = await loadNews();
    return Response.json({ events }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error(error);
    const detail = error instanceof FeedError ? error.message : "news_unavailable";
    return Response.json({ error: "news_unavailable", detail }, { status: 502 });
  }
}
