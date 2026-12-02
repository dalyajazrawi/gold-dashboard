import { FeedError, loadNews } from "@/lib/feed";
import { connection } from "next/server";

export const maxDuration = 60;

export async function GET() {
  await connection();
  try {
    const events = await loadNews();
    return Response.json({ events }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error(error);
    const detail = error instanceof FeedError ? error.message : "news_unavailable";
    return Response.json({ error: "news_unavailable", detail }, { status: 502 });
  }
}
