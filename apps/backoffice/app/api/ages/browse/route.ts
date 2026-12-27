import { NextRequest, NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import type { AgeBrowsePage } from "@/lib/api";
import { withRoute } from "@/lib/server/api-handler";

export const GET = withRoute(async (request: NextRequest) => {
  const data = await apiFetch<AgeBrowsePage>(`/ages/browse${request.nextUrl.search}`);
  return NextResponse.json(data);
}, { fallback: "Failed" });
