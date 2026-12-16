import { NextResponse, NextRequest } from "next/server";
import { apiFetch } from "@/lib/api";
import { withRoute } from "@/lib/server/api-handler";
import { invalidateAfter } from "@/lib/cache";

type Params = Promise<{ seriesId: string }>;

export const PUT = withRoute(async (request: NextRequest, { params }: { params: Params }) => {
  const { seriesId } = await params;
  const body = await request.json();
  const data = await apiFetch(`/series/${seriesId}/min-age`, {
    method: "PUT",
    body: JSON.stringify(body),
  });
  invalidateAfter({ type: "genres.changed", seriesIds: [seriesId] });
  return NextResponse.json(data);
}, { fallback: "Failed to update minimum age" });
