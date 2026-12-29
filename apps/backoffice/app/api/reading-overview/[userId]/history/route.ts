import { NextRequest, NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import type { UserReadingOverviewHistoryPageDto } from "@/lib/api";
import { withRoute } from "@/lib/server/api-handler";

export const GET = withRoute(async (
  request: NextRequest,
  { params }: { params: Promise<{ userId: string }> },
) => {
  const { userId } = await params;
  const qs = request.nextUrl.search;
  const data = await apiFetch<UserReadingOverviewHistoryPageDto>(`/admin/reading-overview/${userId}/history${qs}`);
  return NextResponse.json(data);
}, { fallback: "Failed" });
