import { NextRequest, NextResponse } from "next/server";
import { apiFetch } from "@/lib/api";
import type { UserReadingYearDto } from "@/lib/api";
import { withRoute } from "@/lib/server/api-handler";

export const GET = withRoute(async (
  request: NextRequest,
  { params }: { params: Promise<{ userId: string }> },
) => {
  const { userId } = await params;
  const qs = request.nextUrl.search;
  const data = await apiFetch<UserReadingYearDto>(`/admin/reading-overview/${userId}/year${qs}`);
  return NextResponse.json(data);
}, { fallback: "Failed" });
