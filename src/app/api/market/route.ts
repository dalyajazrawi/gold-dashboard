import { loadMarket, FeedError } from "@/lib/feed";
import { isTimeframe } from "@/lib/market/analyze";
import { connection, type NextRequest } from "next/server";

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  await connection();
  const timeframe = request.nextUrl.searchParams.get("tf") ?? "5m";
  if (!isTimeframe(timeframe)) {
    return Response.json({ error: "bad_timeframe" }, { status: 400 });
  }
  try {
    const bundle = await loadMarket(timeframe);
    return Response.json(bundle, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error(error);
    const detail = error instanceof FeedError ? error.message : "market_unavailable";
    return Response.json({ error: "market_unavailable", detail }, { status: 502 });
  }
}
